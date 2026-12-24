'use client';
import type { School } from '@/lib/types';

export default function SchoolPicker({schools,value,onChange}:{schools:School[];value:string;onChange:(id:string)=>void}){
  return <div className="school-picker">
    <label>选择学校<select name="school_id" value={schools.some(s=>s.id===value)?value:''} required onChange={e=>onChange(e.target.value)}>
      <option value="">请选择学校或校区</option>
      {schools.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
    </select></label>
  </div>;
}
