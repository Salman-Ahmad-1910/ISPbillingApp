import { redirect } from 'next/navigation';

// Fiber Pieces moved from Sales to Inventory; keep old links working.
export default function OldFiberPiecesPage() {
  redirect('/inventory/fiber-pieces');
}
