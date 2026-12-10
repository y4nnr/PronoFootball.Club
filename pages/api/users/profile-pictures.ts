import { NextApiRequest, NextApiResponse } from 'next';
import { getSession } from 'next-auth/react';
import { prisma } from '../../../lib/prisma';
import { shortenAvatarUrl } from '../../../lib/avatar';

interface UserWithImage {
  id: string;
  name: string | null;
  profilePictureUrl: string | null;
  updatedAt: Date;
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    return res.status(405).json({ message: 'Method not allowed' });
  }

  try {
    const session = await getSession({ req });
    if (!session) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    // Fetch all users with their profile pictures (excluding admin users).
    // We also pull id + updatedAt so each URL can be shortened to a
    // /api/avatar/<id>?v=<updatedAt> proxy — the raw data: bytes would blow
    // up this payload (~1.2 MB of base64 for 11 users).
    const users = await prisma.user.findMany({
      where: {
        role: {
          not: 'admin'
        }
      },
      select: {
        id: true,
        name: true,
        profilePictureUrl: true,
        updatedAt: true,
      }
    });

    // Create a mapping of user names to profile pictures
    const profilePictures: { [key: string]: string } = {};

    users.forEach((user: UserWithImage) => {
      if (user.name && user.profilePictureUrl) {
        const short = shortenAvatarUrl(user.profilePictureUrl, user.id, user.updatedAt);
        if (short) profilePictures[user.name] = short;
      }
    });

    res.status(200).json(profilePictures);
  } catch (error) {
    console.error('Error fetching user profile pictures:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
} 