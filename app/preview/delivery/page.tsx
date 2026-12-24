import { notFound } from 'next/navigation';
import DeliveryPreview from '@/prototypes/delivery/delivery-preview';
import '@/prototypes/delivery/delivery-preview.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: '配送工作台 · 本地设计预览' };

export default function Page() {
  // An explicit local flag keeps the prototype unavailable in normal deployments.
  if (process.env.DELIVERY_PREVIEW !== '1') notFound();
  return <DeliveryPreview />;
}
