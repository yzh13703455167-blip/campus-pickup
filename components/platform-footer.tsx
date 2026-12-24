'use client';
import {useEffect,useRef} from 'react';

/** 保留平台标识，集中到页尾，不让平台插入位置影响手机按钮或后台页头。 */
export default function PlatformFooter(){
  const slot=useRef<HTMLElement>(null);
  useEffect(()=>{
    function placeBadge(){
      const badge=document.getElementById('nl-badge-frame');
      if(badge&&slot.current&&badge.parentElement!==slot.current)slot.current.appendChild(badge);
    }
    placeBadge();
    const observer=new MutationObserver(placeBadge);
    observer.observe(document.body,{childList:true,subtree:true});
    return()=>observer.disconnect();
  },[]);
  return <footer ref={slot} className="platform-badge-footer" aria-label="网站平台标识"/>;
}
