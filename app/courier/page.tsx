import type { Metadata } from 'next';
import CourierApp from '@/components/courier-app';

export const metadata:Metadata={title:'配送员工作台 · 校园代取'};
export default function CourierPage(){return <CourierApp/>;}
