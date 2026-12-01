import type { APIRoute } from 'astro';
import { ODBL_URL, OSM_COPYRIGHT_URL, cuisineLabel, isOsm, placePath } from '../../lib/directory';
import { getOutlets } from '../../lib/directory-data';
import { absoluteUrl } from '../../lib/site';

// ODbL 1.0 share-alike (section 4.4): the outlet data we publicly use from OpenStreetMap is offered
// back here, in full, under the same licence. Only OSM-derived fields are included.
export const GET: APIRoute = () => {
  const outlets = getOutlets()
    .filter(isOsm)
    .sort((a, b) => a.source_reference.localeCompare(b.source_reference))
    .map((o) => ({
      osm: o.source_reference,
      osm_last_edited: o.verified_at,
      retrieved: o.retrieved_at,
      name: o.name,
      type: o.outlet_type,
      lat: o.lat,
      lng: o.lng,
      locality: o.locality,
      city: o.city,
      address: o.address,
      phone: o.phone,
      website: o.website,
      opening_hours: o.opening_hours,
      pure_veg: o.is_pure_veg,
      cuisines: o.cuisines.map(cuisineLabel),
      amenities: o.amenities,
      page: absoluteUrl(placePath(o)),
    }));
  const body = {
    license: 'ODbL-1.0',
    license_url: ODBL_URL,
    attribution: '© OpenStreetMap contributors',
    attribution_url: OSM_COPYRIGHT_URL,
    note:
      'Derivative of OpenStreetMap data, as published on FoodFantasy.in directory pages. Locality = within about 1 km of the locality\'s OpenStreetMap place element. Cuisine values are OSM cuisine tags mapped to FoodFantasy cuisine groups; unmapped values are dropped. Free to use, share and adapt under the ODbL 1.0.',
    count: outlets.length,
    outlets,
  };
  return new Response(JSON.stringify(body, null, 1) + '\n', { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
};
