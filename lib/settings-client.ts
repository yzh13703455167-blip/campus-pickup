'use client';
import {useEffect,useSyncExternalStore} from 'react';
import {api,RequestError} from './client';
import type {Settings} from './types';

// 这里只保存公开设置。订单、身份、管理员数据不进入这个共享缓存。
const ttl=60000;
const empty:{data:Settings|null;error:RequestError|null;updatedAt:number;loading:boolean}={data:null,error:null,updatedAt:0,loading:false};
let snapshot=empty,pending:Promise<void>|null=null,version=0,pendingFresh=false,retryAt=0,failures=0;
const subscribers=new Set<()=>void>();
const subscribe=(listener:()=>void)=>{subscribers.add(listener);return()=>{subscribers.delete(listener);};};
function publish(next:typeof empty){snapshot=next;subscribers.forEach(fn=>fn());}
export function saveSettings(value:Settings){if(snapshot.data&&Date.parse(value.updated_at)<Date.parse(snapshot.data.updated_at)){publish({...snapshot,error:null,loading:false,updatedAt:Date.now()});return;}version++;retryAt=0;failures=0;publish({data:value,error:null,updatedAt:Date.now(),loading:false});}
async function readSettings(force=false):Promise<void>{
  if(document.visibilityState==='hidden'||navigator.onLine===false)return;
  if(pending){const wasFresh=pendingFresh;await pending;if(force&&!wasFresh)await readSettings(true);return;}
  if(!force&&(Date.now()<retryAt||(snapshot.data&&Date.now()-snapshot.updatedAt<ttl)))return;
  const started=version;publish({...snapshot,loading:true});
  pendingFresh=force;
  pending=(async()=>{
    try{
      // 主动刷新走独立的不缓存地址，避免改价后的重试再次拿到 CDN 旧价格。
      const value=await api<Settings>(force?'/api/settings?fresh=1':'/api/settings',{cache:force?'no-store':'default'});
      if(version===started)saveSettings(value);
    }catch(e){if(version===started){failures=Math.min(failures+1,4);retryAt=Date.now()+Math.min(ttl*2**(failures-1),300000);publish({...snapshot,error:e as RequestError,loading:false});}}
    finally{pending=null;pendingFresh=false;}
  })();
  await pending;
}
export function useSettings({enabled=true,poll=false}:{enabled?:boolean;poll?:boolean}={}){
  const state=useSyncExternalStore(subscribe,()=>snapshot,()=>empty);
  useEffect(()=>{
    if(!enabled)return;
    let timer:ReturnType<typeof setTimeout>|undefined,disposed=false;
    const active=()=>document.visibilityState!=='hidden'&&navigator.onLine!==false;
    function schedule(){clearTimeout(timer);if(poll&&active()&&!disposed)timer=setTimeout(check,Math.max(1000,snapshot.error?retryAt-Date.now():ttl-(Date.now()-snapshot.updatedAt)));}
    async function check(){await readSettings();schedule();}
    function activity(){clearTimeout(timer);if(active())void check();}
    void check();
    window.addEventListener('focus',activity);window.addEventListener('online',activity);window.addEventListener('offline',activity);document.addEventListener('visibilitychange',activity);
    return()=>{disposed=true;clearTimeout(timer);window.removeEventListener('focus',activity);window.removeEventListener('online',activity);window.removeEventListener('offline',activity);document.removeEventListener('visibilitychange',activity);};
  },[enabled,poll]);
  return {...state,refresh:()=>readSettings(true),check:()=>readSettings(),setData:saveSettings};
}
