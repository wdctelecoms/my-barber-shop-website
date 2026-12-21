import { getShop, getSupabase } from './supabase.js';

export const fallbackServices = [
  { id: '20000000-0000-4000-8000-000000000001', name: 'Black Dye', description: 'Professional black hair dye service.', duration_min: 45, price: 50, display_order: 1 },
  { id: '20000000-0000-4000-8000-000000000002', name: 'Men Hair Cut', description: 'Clean and tailored haircut for men.', duration_min: 30, price: 50, display_order: 2 },
  { id: '20000000-0000-4000-8000-000000000003', name: 'Ladies Hair Cut', description: 'Neat and stylish haircut for ladies.', duration_min: 45, price: 70, display_order: 3 },
  { id: '20000000-0000-4000-8000-000000000004', name: 'Children Hair Cut', description: 'Neat haircut for children.', duration_min: 30, price: 30, display_order: 4 },
  { id: '20000000-0000-4000-8000-000000000005', name: 'Black Dye + Hair Cut', description: 'Black dye combined with a professional haircut.', duration_min: 60, price: 80, display_order: 5 },
  { id: '20000000-0000-4000-8000-000000000006', name: 'Express Service', description: 'Fast grooming service for clients on the move.', duration_min: 30, price: 80, display_order: 6 },
  { id: '20000000-0000-4000-8000-000000000007', name: 'Shaving + Lining', description: 'Clean shave finished with a sharp line-up.', duration_min: 30, price: 30, display_order: 7 },
  { id: '20000000-0000-4000-8000-000000000008', name: 'Shaving Only', description: 'Clean and professional shaving service.', duration_min: 20, price: 20, display_order: 8 },
  { id: '20000000-0000-4000-8000-000000000009', name: 'Lining Only', description: 'Sharp and precise hairline finish.', duration_min: 15, price: 20, display_order: 9 },
  { id: '20000000-0000-4000-8000-000000000010', name: 'Booking', description: 'Reserve your appointment with High Stars Barbershop.', duration_min: 60, price: 350, display_order: 10 }
];

export function priceLabel(price) {
  return `K${Number(price).toLocaleString('en-ZM')}`;
}

export async function loadServices() {
  const shop = await getShop();
  const client = await getSupabase();
  const { data, error } = await client
    .from('services')
    .select('id,name,description,duration_min,price,display_order')
    .eq('shop_id', shop.id)
    .eq('active', true)
    .order('display_order')
    .order('name');
  if (error) throw error;
  return data;
}

export async function getServicesOrFallback() {
  try {
    const services = await loadServices();
    return { services, online: true };
  } catch {
    return { services: fallbackServices, online: false };
  }
}
