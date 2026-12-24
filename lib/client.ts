'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
export class RequestError extends Error {
  constructor(message: string, public status = 0, public code = '') { super(message); }
}
export async function api<T>(url: string, options?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const externalSignal = options?.signal;
  const abort = () => controller.abort();
  if (externalSignal?.aborted) abort();
  externalSignal?.addEventListener('abort', abort, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 15000);
  try {
    if(controller.signal.aborted)throw new DOMException('请求已取消','AbortError');
    const response = await fetch(url, { ...options, signal: controller.signal, credentials: 'same-origin', cache: options?.cache ?? 'no-store', headers: {
      ...(options?.body && !(options.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...options?.headers,
    } });
    const data = await response.json().catch(error => {
      if (controller.signal.aborted) throw error;
      throw new RequestError('服务返回的数据有误，请刷新页面后重试。');
    });
    if (!response.ok) throw new RequestError(data.error || '请求失败，请稍后重试。',response.status,data.code);
    return data as T;
  } catch(error) {
    if (timedOut) throw new RequestError('请求超时，请重试；重复提交不会产生重复订单。');
    if (error instanceof RequestError) throw error;
    if(error instanceof Error && error.name==='AbortError') throw error;
    throw new RequestError('网络连接失败，请检查网络后重试。');
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', abort);
  }
}

type ReadOptions<T> = {
  staleTimeMs?: number;
  refreshOnFocus?: boolean;
  merge?: (previous:T|null,next:T)=>T;
};
/** 打开、重新聚焦或手动操作时读取；不定时轮询，不共享私人数据缓存。 */
export function useLive<T>(url:string,enabled=true,options:ReadOptions<T>={}){
  const [state,setState]=useState<{url:string;data:T|null;error:RequestError|null;updatedAt:number}>({url,data:null,error:null,updatedAt:0});
  const [loading,setLoading]=useState(false);const [tick,setTick]=useState(0);
  const snapshot=useRef(state);snapshot.current=state;
  const latestOptions=useRef(options);latestOptions.current=options;
  const trigger=useRef<{url:string;tick:number;enabled:boolean}|null>(null);
  const {staleTimeMs=30000,refreshOnFocus=true}=options;
  const refresh=useCallback(()=>setTick(x=>x+1),[]);
  useEffect(()=>{
    const previous=trigger.current;trigger.current={url,tick,enabled};
    if(!enabled){setLoading(false);return;}
    let disposed=false,fetching=false,queued=false;
    let controller:AbortController|undefined;
    let needsRead=!previous||previous.url!==url||!previous.enabled||previous.tick!==tick||snapshot.current.url!==url||!snapshot.current.data;
    const visible=()=>document.visibilityState!=='hidden'&&navigator.onLine!==false;
    async function load(force=false){
      if(disposed)return;
      if(!visible()){if(force)needsRead=true;return;}
      if(fetching){if(force)queued=true;return;}
      const current=snapshot.current.url===url?snapshot.current:null;
      if(!force&&current?.data&&Date.now()-current.updatedAt<staleTimeMs)return;
      fetching=true;needsRead=false;controller=new AbortController();const active=controller;setLoading(true);
      try{
        const value=await api<T>(url,{signal:active.signal});
        if(disposed||active.signal.aborted)return;
        const data=latestOptions.current.merge?latestOptions.current.merge(current?.data??null,value):value;
        const next={url,data,error:null,updatedAt:Date.now()};snapshot.current=next;setState(next);
      }catch(e){
        if(!disposed&&!active.signal.aborted){
          const error=e as RequestError;
          const next={url,data:current?.data??null,error,updatedAt:current?.updatedAt??0};snapshot.current=next;setState(next);
        }
      }finally{
        fetching=false;if(controller===active)controller=undefined;if(!disposed){setLoading(false);if(queued){queued=false;void load(true);}}
      }
    }
    function activity(){
      if(!visible()){if(controller&&!controller.signal.aborted)needsRead=true;controller?.abort();return;}
      if(needsRead)void load(true);
      else if(refreshOnFocus)void load(false);
    }
    if(needsRead)void load(true);
    window.addEventListener('focus',activity);window.addEventListener('online',activity);window.addEventListener('offline',activity);document.addEventListener('visibilitychange',activity);
    return()=>{disposed=true;controller?.abort();window.removeEventListener('focus',activity);window.removeEventListener('online',activity);window.removeEventListener('offline',activity);document.removeEventListener('visibilitychange',activity);};
  },[url,enabled,tick,staleTimeMs,refreshOnFocus]);
  const current=state.url===url?state:null;
  return {data:current?.data??null,error:current?.error??null,updatedAt:current?.updatedAt??0,loading,refresh};
}
export function syncTime(time:number){return time?new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(time)):'尚未更新';}
