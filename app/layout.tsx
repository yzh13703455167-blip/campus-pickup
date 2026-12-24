import type { Metadata, Viewport } from 'next';
import './globals.css';
import PlatformFooter from '@/components/platform-footer';
export const metadata:Metadata={title:'校园代取 · 少走一段路',description:'快递、外卖，顺路帮你带回来。',robots:{index:false,follow:false},appleWebApp:{capable:true,statusBarStyle:'default',title:'校园代取'}};
export const viewport:Viewport={width:'device-width',initialScale:1,viewportFit:'cover',themeColor:'#f7f9f6'};
export default function RootLayout({children}:{children:React.ReactNode}){return <html lang="zh-CN"><body>{children}<PlatformFooter/></body></html>}
