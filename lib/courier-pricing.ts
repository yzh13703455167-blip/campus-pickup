import type { PickupItem, PriceBreakdown, Settings } from './types';

export type CourierRates = {
  food_sunny_price: number | null;
  food_rainy_price: number | null;
  parcel_one: number;
  parcel_two: number;
  parcel_three: number;
  parcel_four: number;
  parcel_extra: number;
  parcel_rain_extra: number;
  parcel_heavy: number;
};

export const defaultParcelRates = {
  parcel_one: 200, parcel_two: 350, parcel_three: 500, parcel_four: 700,
  parcel_extra: 200, parcel_rain_extra: 100, parcel_heavy: 500,
};

export const rateFields = [
  'food_sunny_price','food_rainy_price','parcel_one','parcel_two','parcel_three',
  'parcel_four','parcel_extra','parcel_rain_extra','parcel_heavy',
] as const;

export function foodPrice(settings: Pick<Settings,'weather'|'rainy_price'|'sunny_price'>, prices?: CourierRates|null){
  return settings.weather==='rainy' ? prices?.food_rainy_price??settings.rainy_price : prices?.food_sunny_price??settings.sunny_price;
}

export function normalParcelPrice(count:number, rates=defaultParcelRates){
  switch(count){
    case 0: return 0;
    case 1: return rates.parcel_one;
    case 2: return rates.parcel_two;
    case 3: return rates.parcel_three;
    default: return rates.parcel_four+(count-4)*rates.parcel_extra;
  }
}

export function parcelPrice(items:Pick<PickupItem,'is_heavy'>[],weather:Settings['weather'],rates=defaultParcelRates):PriceBreakdown{
  const heavy_count=items.filter(x=>x.is_heavy).length;
  const normal_count=items.length-heavy_count;
  const normal_amount=normalParcelPrice(normal_count,rates);
  const rain_amount=weather==='rainy'?normal_count*rates.parcel_rain_extra:0;
  const heavy_amount=heavy_count*rates.parcel_heavy;
  return {normal_count,heavy_count,normal_amount,rain_amount,heavy_amount,total:normal_amount+rain_amount+heavy_amount};
}

export function startingParcelPrice(weather:Settings['weather'],rates=defaultParcelRates){
  const rain=weather==='rainy'?rates.parcel_rain_extra:0;
  return Math.min(rates.parcel_one+rain,rates.parcel_two+2*rain,rates.parcel_three+3*rain,rates.parcel_four+4*rain,rates.parcel_heavy);
}
