/**
 * /bilan/[year] — direct link to the Bilan story. Renders the same overlay
 * as the dashboard banner, over a plain dark backdrop. Closing navigates
 * back to /dashboard (that's where the banner lives).
 *
 * The overlay is a client-side modal (portal to <body>), so this page itself
 * stays empty — Next.js renders an empty frame underneath while the overlay
 * fills the viewport. On close we go to /dashboard rather than router.back()
 * so a direct URL paste still leads somewhere.
 */
import { useRouter } from 'next/router';
import { useSession } from 'next-auth/react';
import { useEffect } from 'react';
import Head from 'next/head';
import { GetServerSideProps } from 'next';
import BilanOverlay from '../../components/BilanOverlay';

type Props = { year: number };

export const getServerSideProps: GetServerSideProps<Props> = async ctx => {
  const yearStr = Array.isArray(ctx.params?.year) ? ctx.params?.year[0] : ctx.params?.year;
  const year = Number(yearStr);
  if (!Number.isInteger(year) || year < 2016 || year > 2099) return { notFound: true };
  return { props: { year } };
};

export default function BilanPage({ year }: Props) {
  const router = useRouter();
  const { status } = useSession();

  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/');
  }, [status, router]);

  if (status === 'loading' || status === 'unauthenticated') {
    return (
      <div className="fixed inset-0 bg-black text-white grid place-items-center">
        <div className="text-sm uppercase tracking-widest opacity-60 animate-pulse">Le Bilan {year}</div>
      </div>
    );
  }

  return (
    <>
      <Head>
        <title>{`Le Bilan ${year} · Toopil`}</title>
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, maximum-scale=1, user-scalable=no" />
      </Head>
      {/* The overlay portals to <body> and covers everything. */}
      <BilanOverlay year={year} onClose={() => router.push('/dashboard')} backdrop="dark" />
    </>
  );
}
