import { notFound } from 'next/navigation';
import { requireCrmAccessOrThrow } from '@/lib/authz';
import PosTebligBoardClient from './PosTebligBoardClient';

// EFT-POS / 507 board: firms dragged between columns (Account Atama style). Super admin only.
export default async function PosTebligPage() {
  const me = await requireCrmAccessOrThrow();
  if (me.role !== 'super_admin') notFound();
  return <PosTebligBoardClient />;
}
