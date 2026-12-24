const dayMs=24*60*60*1000;
// Beijing 04:00 is 20:00 UTC on the previous calendar date.
const offsetMs=4*60*60*1000;
export function courierLicenseDay(now:number){
  return Math.floor((now+offsetMs)/dayMs);
}
export function nextCourierLicenseDay(now:number){
  return (courierLicenseDay(now)+1)*dayMs-offsetMs;
}
export function remainingLicenseDays(expiresAt:string,now:number){
  const expires=Date.parse(expiresAt);
  if(!Number.isFinite(expires)||expires<=now)return 0;
  return Math.max(0,courierLicenseDay(expires)-courierLicenseDay(now));
}
export function licenseExpiryLabel(expiresAt:string){
  return new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'long',day:'numeric'}).format(new Date(expiresAt))+' 04:00';
}
