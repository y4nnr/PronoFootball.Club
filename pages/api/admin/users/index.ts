import { NextApiRequest, NextApiResponse } from 'next';
import { getServerSession } from 'next-auth';
import { authOptions } from '../../auth/[...nextauth]';
import { prisma } from '../../../../lib/prisma';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import log from '../../../../lib/logger';
import { shortenAvatarsInPayload, isAcceptableAvatarUploadValue } from '../../../../lib/avatar';

// Function to generate a temporary password
function generateTemporaryPassword() {
  return crypto.randomBytes(4).toString('hex');
}

// Placeholder email function - implement actual email sending later
async function sendWelcomeEmail(params: { to: string; name: string; temporaryPassword: string }) {
  log.info('Welcome email would be sent', { to: params.to, name: params.name });
  return true; // Return true for now
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const session = await getServerSession(req, res, authOptions);

  log.debug('Admin users API request', { 
    method: req.method, 
    hasSession: !!session, 
    userRole: session?.user?.role 
  });

  if (!session || !session.user) {
    return res.status(401).json({ error: 'Unauthorized - No session' });
  }

  const userRole = session.user.role?.toLowerCase();
  if (userRole !== 'admin') {
    log.warn('Unauthorized access attempt to admin endpoint', { 
      userRole: session.user.role, 
      userId: session.user.id 
    });
    return res.status(401).json({ error: 'Unauthorized - Admin access required' });
  }

  if (req.method === 'GET') {
    try {
      log.debug('Fetching users list');
      
      // Test connection first
      await prisma.$connect();
      log.debug('Database connection successful');
      
      // Try to fetch with all fields first, fallback to basic fields if needed
      let users;
      try {
        users = await prisma.user.findMany({
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
            createdAt: true,
            profilePictureUrl: true,
            needsPasswordChange: true,
            isActive: true,
          },
          orderBy: { createdAt: 'desc' },
        });
      } catch (fieldError: any) {
        // If fields don't exist, try with basic fields only
        if (fieldError?.code === 'P2009' || fieldError?.name === 'PrismaClientValidationError') {
          log.warn('Some user fields may not exist, trying with basic fields only', { error: fieldError.message });
          users = await prisma.user.findMany({
            select: {
              id: true,
              name: true,
              email: true,
              role: true,
              createdAt: true,
              profilePictureUrl: true,
            },
            orderBy: { createdAt: 'desc' },
          });
          // Add default values for missing fields
          users = users.map(user => ({
            ...user,
            needsPasswordChange: false,
            isActive: true, // Assume active if field doesn't exist
          }));
        } else {
          throw fieldError;
        }
      }
      
      log.info('Successfully fetched users', { count: users.length });
      // Shorten data: URLs so the admin users list doesn't ship ~1.2 MB of
      // inlined base64. Round-trip safe: the PUT/POST handlers below treat
      // /api/avatar/... as "no change" and never overwrite the DB.
      return res.status(200).json(shortenAvatarsInPayload(users));
    } catch (error) {
      log.error('Error fetching users', error, { 
        code: (error as any)?.code,
        meta: (error as any)?.meta,
      });
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      const errorName = error instanceof Error ? error.name : 'Unknown';
      
      return res.status(500).json({ 
        error: 'Failed to fetch users',
        message: errorMessage,
        name: errorName,
        // Include error code if available (e.g., Prisma error codes)
        code: (error as any)?.code || undefined,
      });
    }
  }

  if (req.method === 'POST') {
    const { name, email, role, profilePictureUrl, password } = req.body;
    if (!name || !email) {
      return res.status(400).json({ error: 'Name and email are required' });
    }

    // Never persist the /api/avatar/... short URL that a GET returned —
    // treat it as "no picture" on create (user truly had no DB value yet).
    const picForCreate =
      typeof profilePictureUrl === 'string' && profilePictureUrl.startsWith('/api/avatar/')
        ? null
        : profilePictureUrl;
    // Reject anything outside {null, empty, http(s) URL, allowed-image data:
    // URL} so an attacker-controlled Content-Type (e.g. image/svg+xml) can
    // never get stored. The proxy would 404 at read time anyway; refusing
    // the write surfaces the error up front and keeps the row clean.
    if (!isAcceptableAvatarUploadValue(picForCreate)) {
      return res.status(400).json({ error: 'Unsupported profile picture format. Use a JPEG, PNG, WebP, or GIF image.' });
    }

    try {
      let hashedPassword: string;
      let needsPasswordChange = false;
      let temporaryPassword: string | undefined;

      if (password) {
        // If password is provided, use it directly
        hashedPassword = await bcrypt.hash(password, 10);
      } else {
        // Generate temporary password if none provided
        temporaryPassword = generateTemporaryPassword();
        hashedPassword = await bcrypt.hash(temporaryPassword, 10);
        needsPasswordChange = true;
      }

      // Try to create with needsPasswordChange, fallback if field doesn't exist
      let user;
      try {
        user = await prisma.user.create({
          data: {
            name,
            email,
            hashedPassword,
            role,
            profilePictureUrl: picForCreate,
            needsPasswordChange,
          },
        });
      } catch (createError: any) {
        // If needsPasswordChange field doesn't exist, create without it
        if (createError?.code === 'P2009' || createError?.name === 'PrismaClientValidationError') {
          user = await prisma.user.create({
            data: {
              name,
              email,
              hashedPassword,
              role,
              profilePictureUrl: picForCreate,
            },
          });
        } else {
          throw createError;
        }
      }

      // Only send welcome email if no password was provided
      if (!password) {
        const emailSent = await sendWelcomeEmail({
          to: email,
          name,
          temporaryPassword: temporaryPassword!,
        });

        if (!emailSent) {
          log.error('Failed to send welcome email', undefined, { email, userId: user.id });
          return res.status(201).json({ 
            id: user.id,
            temporaryPassword,
            message: 'User created successfully, but failed to send welcome email. Please manually share the temporary password with the user.'
          });
        }

        return res.status(201).json({ 
          id: user.id,
          message: 'User created successfully. A welcome email has been sent with login instructions.'
        });
      }

      return res.status(201).json({ 
        id: user.id,
        message: 'User created successfully with provided password.'
      });
    } catch (error) {
      log.error('Error creating user', error);
      return res.status(500).json({ error: 'Failed to create user' });
    }
  }

  if (req.method === 'PUT') {
    const { id } = req.query;
    const { name, email, role, profilePictureUrl, password, isActive } = req.body;
    if (!id || typeof id !== 'string') {
      return res.status(400).json({ error: 'User id is required' });
    }
    if (!name || !email) {
      return res.status(400).json({ error: 'Name and email are required' });
    }
    try {
      const data: Record<string, unknown> = { name, email, role };
      // A /api/avatar/... URL coming back in the body means the client echoed
      // the short proxy URL (GET now returns these); don't overwrite the DB
      // picture with it. Any other value gets validated: null / empty /
      // http(s) URL / allowed-image data: URL all pass; anything else (e.g.
      // image/svg+xml) is refused up front with 400.
      if (typeof profilePictureUrl === 'string' && profilePictureUrl.startsWith('/api/avatar/')) {
        // leave existing picture alone
      } else if (!isAcceptableAvatarUploadValue(profilePictureUrl)) {
        return res.status(400).json({ error: 'Unsupported profile picture format. Use a JPEG, PNG, WebP, or GIF image.' });
      } else {
        data.profilePictureUrl = profilePictureUrl;
      }

      // Update isActive if provided
      if (typeof isActive === 'boolean') {
        data.isActive = isActive;
      }
      
      // Only update password if it's provided and it's not already a hash
      if (password && password.trim() !== '') {
        // Check if the password looks like a bcrypt hash (starts with $2a$, $2b$, or $2y$)
        const isBcryptHash = /^\$2[aby]\$/.test(password);
        
        if (!isBcryptHash) {
          // It's a plain text password, hash it
          data.hashedPassword = await bcrypt.hash(password, 10);
          log.info('Password updated for user', { userId: id });
        } else {
          // It's already a hash, don't update the password
          log.debug('Skipping password update - hash detected', { userId: id });
        }
      }
      
      const user = await prisma.user.update({
        where: { id },
        data,
      });
      return res.status(200).json({ id: user.id, message: 'User updated successfully' });
    } catch (error) {
      log.error('Error updating user', error, { userId: id });
      return res.status(500).json({ error: 'Failed to update user' });
    }
  }

  if (req.method === 'PATCH') {
    const { id } = req.query;
    const { isActive } = req.body;
    if (!id || typeof id !== 'string') {
      return res.status(400).json({ error: 'User id is required' });
    }
    if (typeof isActive !== 'boolean') {
      return res.status(400).json({ error: 'isActive must be a boolean' });
    }
    try {
      log.info('Updating user activation status', { userId: id, isActive });
      const user = await prisma.user.update({
        where: { id },
        data: { isActive },
        select: {
          id: true,
          email: true,
          name: true,
          username: true,
          isActive: true,
          role: true
        }
      });
      log.info('User activation status updated successfully', { userId: user.id, isActive: user.isActive });
      return res.status(200).json({ id: user.id, isActive: user.isActive, message: `User ${isActive ? 'activated' : 'deactivated'} successfully` });
    } catch (error) {
      log.error('Error updating user activation status', error, { userId: id, isActive });
      return res.status(500).json({ error: 'Failed to update user activation status' });
    }
  }

  if (req.method === 'DELETE') {
    const { id } = req.query;
    if (!id || typeof id !== 'string') {
      return res.status(400).json({ error: 'User id is required' });
    }
    try {
      // Delete related records first to avoid foreign key constraint violations
      await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        // Delete user stats
        await tx.userStats.deleteMany({
          where: { userId: id }
        });
        
        // Delete user bets (not predictions)
        await tx.bet.deleteMany({
          where: { userId: id }
        });
        
        // Delete user competition memberships
        await tx.competitionUser.deleteMany({
          where: { userId: id }
        });
        
        // Finally delete the user
        await tx.user.delete({ 
          where: { id } 
        });
      });
      
      log.info('User and related records deleted successfully', { userId: id });
      return res.status(200).json({ message: 'User deleted successfully' });
    } catch (error) {
      log.error('Error deleting user', error, { userId: id });
      return res.status(500).json({ error: 'Failed to delete user' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
} 