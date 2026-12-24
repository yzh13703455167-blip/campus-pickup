'use client';
import { useState } from 'react';
import { api, RequestError, useLive } from '@/lib/client';
import { rateFields, type CourierRates } from '@/lib/courier-pricing';
import { courierRatesSchema } from '@/lib/validation';
import { money } from '@/lib/types';
import { Button, Loading, Notice } from './ui';

const address='/api/courier/pricing';
type Pricing={rates:CourierRates;defaults:{sunny_price:number;rainy_price:number}};
type Field=typeof rateFields[number];
const fields:Record<Field,{label:string;max:number;min?:number;optional?:boolean}>={
  food_sunny_price:{label:'晴天外卖（元／单）',max:1000,optional:true},
  food_rainy_price:{label:'雨天外卖（元／单）',max:1000,optional:true},
  parcel_one:{label:'普通快递 1 件',max:25},
  parcel_two:{label:'普通快递 2 件合计',max:50},
  parcel_three:{label:'普通快递 3 件合计',max:75},
  parcel_four:{label:'普通快递 4 件合计',max:100},
  parcel_extra:{label:'第 5 件起，每多 1 件',max:25},
  parcel_rain_extra:{label:'雨天普通件，每件加价',max:25,min:0},
  parcel_heavy:{label:'超过 2 kg 的重物，每件',max:50},
};

export default function CourierPricing({onUnauthorized}:{onUnauthorized:()=>void}){
  const load=useLive<Pricing>(address,true,{refreshOnFocus:false});
  const [saved,setSaved]=useState<Pricing|null>(null);
  if(load.error)return <Notice>{load.error.message}<button type="button" className="text-button" onClick={load.error.status===401?onUnauthorized:load.refresh}>重试</button></Notice>;
  if(!load.data)return <Loading/>;
  const pricing=saved??load.data;
  return <RateForm pricing={pricing} onSave={rates=>setSaved({...pricing,rates})} onUnauthorized={onUnauthorized}/>;
}

function RateForm({pricing,onSave,onUnauthorized}:{pricing:Pricing;onSave:(rates:CourierRates)=>void;onUnauthorized:()=>void}){
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  function field(key:Field){
    const {label,min=0.01,max,optional}=fields[key];
    const placeholder=key==='food_sunny_price'?money(pricing.defaults.sunny_price):key==='food_rainy_price'?money(pricing.defaults.rainy_price):undefined;
    const value=pricing.rates[key];
    return <label key={key}>{label}<input name={key} type="number" inputMode="decimal" min={min} max={max} step="0.01" defaultValue={value===null?'':money(value)} placeholder={placeholder} required={!optional}/></label>;
  }
  async function save(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(busy)return;
    setError('');setMessage('');
    const data=new FormData(e.currentTarget);
    const draft=Object.fromEntries(rateFields.map(key=>{
      const raw=String(data.get(key)??'').trim();
      const value=raw===''&&fields[key].optional?null:/^\d+(?:\.\d{1,2})?$/.test(raw)?Math.round(Number(raw)*100):NaN;
      return [key,value];
    }));
    const parsed=courierRatesSchema.safeParse(draft);
    if(!parsed.success){const key=parsed.error.issues[0].path[0] as Field|undefined;setError(key&&fields[key]?`请检查「${fields[key].label}」的金额，最多保留两位小数。`:'请检查填写的价格。');return;}
    setBusy(true);
    try{
      await api(address,{method:'PATCH',body:JSON.stringify(parsed.data)});
      onSave(parsed.data);setMessage('价格已保存，新订单按新价计算。');
    }catch(e){if(e instanceof RequestError&&e.status===401)onUnauthorized();else setError((e as Error).message);}
    finally{setBusy(false);}
  }
  return <form className="card settings-card scope-form courier-pricing" onSubmit={save}>
    <h2>我的配送价格</h2>
    <p>只影响你负责的学校和楼栋。新订单用新价，已提交的订单金额不变。</p>
    <fieldset><legend>外卖配送</legend><div className="scope-form-grid">{rateFields.slice(0,2).map(field)}</div><p>外卖价格留空时，沿用总管理台的晴天价或雨天价。</p></fieldset>
    <fieldset><legend>快递配送（单位：元）</legend><div className="scope-form-grid">{rateFields.slice(2).map(field)}</div><p>重物单独按件计价，不叠加普通件的雨天加价。</p></fieldset>
    {error&&<Notice>{error}</Notice>}{message&&<Notice kind="success">{message}</Notice>}
    <Button type="submit" busy={busy}>保存配送价格</Button>
  </form>;
}
