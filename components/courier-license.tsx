'use client';
import {useEffect,useState} from 'react';
import {licenseExpiryLabel,nextCourierLicenseDay,remainingLicenseDays} from '@/lib/courier-license';

// One local timeout for the next business day; no network polling.
export function useLicenseClock(){
  const [now,setNow]=useState(()=>Date.now());
  useEffect(()=>{
    let timer:ReturnType<typeof setTimeout>;
    function sync(){
      const current=Date.now();
      setNow(current);
      clearTimeout(timer);
      timer=setTimeout(sync,Math.max(1,nextCourierLicenseDay(current)-current));
    }
    sync();
    window.addEventListener('focus',sync);
    document.addEventListener('visibilitychange',sync);
    return()=>{clearTimeout(timer);window.removeEventListener('focus',sync);document.removeEventListener('visibilitychange',sync);};
  },[]);
  return now;
}

export function LicenseBadge({expiresAt,days}:{expiresAt:string;days:number}){
  return <p className="courier-license" suppressHydrationWarning>
    <strong className={days===0?'license-expired':''}>{days>0?`许可剩余 ${days} 天`:'许可已到期 · 剩余 0 天'}</strong>
    <span>{licenseExpiryLabel(expiresAt)} 到期（北京时间）</span>
  </p>;
}
