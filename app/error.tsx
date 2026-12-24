'use client';
export default function ErrorPage({reset}:{reset:()=>void}){return <main className="not-found"><h1>页面暂时遇到问题</h1><p>请重试，已提交的订单不会因此丢失。</p><button className="button" onClick={reset}>重新加载</button></main>}
