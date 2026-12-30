import crypto from 'node:crypto';
import { getCountryMeta } from './country-classifier.js';

export const COUNTRY_CENTERS = {
  US: { lat: 39.8283, lng: -98.5795, label: 'United States' },
  CA: { lat: 56.1304, lng: -106.3468, label: 'Canada' },
  IL: { lat: 31.7683, lng: 35.2137, label: 'Jerusalem, Israel' },
  GB: { lat: 51.5074, lng: -0.1278, label: 'London, United Kingdom' },
  DE: { lat: 51.1657, lng: 10.4515, label: 'Germany' },
  FR: { lat: 46.2276, lng: 2.2137, label: 'France' },
  IT: { lat: 41.8719, lng: 12.5674, label: 'Italy' },
  ES: { lat: 40.4637, lng: -3.7492, label: 'Spain' },
  NL: { lat: 52.1326, lng: 5.2913, label: 'Netherlands' },
  PL: { lat: 51.9194, lng: 19.1451, label: 'Poland' },
  BE: { lat: 50.5039, lng: 4.4699, label: 'Belgium' },
  CH: { lat: 46.8182, lng: 8.2275, label: 'Switzerland' },
  AT: { lat: 47.5162, lng: 14.5501, label: 'Austria' },
  SE: { lat: 60.1282, lng: 18.6435, label: 'Sweden' },
  DK: { lat: 56.2639, lng: 9.5018, label: 'Denmark' },
  NO: { lat: 60.472, lng: 8.4689, label: 'Norway' },
  PT: { lat: 39.3999, lng: -8.2245, label: 'Portugal' },
  EU: { lat: 50.8503, lng: 4.3517, label: 'Brussels, Europe' },
  AU: { lat: -25.2744, lng: 133.7751, label: 'Australia' },
  NZ: { lat: -40.9006, lng: 174.886, label: 'New Zealand' },
  BR: { lat: -14.235, lng: -51.9253, label: 'Brazil' },
  MX: { lat: 23.6345, lng: -102.5528, label: 'Mexico' },
  AE: { lat: 25.2048, lng: 55.2708, label: 'Dubai, UAE' },
  SA: { lat: 24.7136, lng: 46.6753, label: 'Riyadh, Saudi Arabia' },
  TR: { lat: 38.9637, lng: 35.2433, label: 'Turkey' },
  CN: { lat: 31.2304, lng: 121.4737, label: 'China' },
  HK: { lat: 22.3193, lng: 114.1694, label: 'Hong Kong' },
  TW: { lat: 25.033, lng: 121.5654, label: 'Taiwan' },
  SG: { lat: 1.3521, lng: 103.8198, label: 'Singapore' },
  JP: { lat: 35.6762, lng: 139.6503, label: 'Tokyo, Japan' },
  KR: { lat: 37.5665, lng: 126.978, label: 'Seoul, South Korea' },
  IN: { lat: 20.5937, lng: 78.9629, label: 'India' },
  ZA: { lat: -30.5595, lng: 22.9375, label: 'South Africa' },
};

export function normalizeAddressText(raw = '') {
  return String(raw || '')
    .replace(/[\r\n\t]+/g, ', ')
    .replace(/\s+/g, ' ')
    .replace(/\s*,\s*/g, ', ')
    .replace(/,+/g, ',')
    .replace(/^,\s*|,\s*$/g, '')
    .trim();
}

export function stripUnitFromAddress(raw = '') {
  return normalizeAddressText(
    String(raw || '')
      .replace(/(?:^|,\s*)(?:suite|ste\.?|unit|apt\.?|room|rm\.?|floor|fl\.?|bldg\.?|building|p\.?\s*o\.?\s*box)\s*[#:\-]?\s*[a-z0-9-]+(?=\s*,|$)/gi, '')
      .replace(/\s+(?:#|suite|ste\.?|unit|apt\.?|room|rm\.?|floor|fl\.?)\s*[#:\-]?\s*[a-z0-9-]+/gi, '')
  );
}

export function computeAddressHash(customer = {}, countryInfo = null) {
  const code = String(countryInfo?.country_code || customer.country_code || customer.country || '').trim().toUpperCase();
  const payload = [normalizeAddressText(customer.address || ''), String(customer.company || '').trim(), code].join('|');
  return crypto.createHash('sha1').update(payload).digest('hex').slice(0, 16);
}

export function buildAddressCandidates(customer = {}, countryInfo = null, customQuery = '') {
  const out = [];
  const seen = new Set();
  const push = (q, precision) => {
    const clean = normalizeAddressText(q);
    if (!clean || clean.length < 2) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ query: clean, precision });
  };

  if (customQuery && String(customQuery).trim()) {
    push(customQuery, 'exact');
  }

  const rawAddr = normalizeAddressText(customer.address || '');
  const meta = countryInfo?.country_code
    ? getCountryMeta(countryInfo.country_code, countryInfo.country_name)
    : null;
  const countryEn = meta && meta.code !== 'UNKNOWN' && meta.code !== 'OTHER' ? meta.en : '';

  if (rawAddr) {
    push(rawAddr, 'exact');
    if (countryEn && !rawAddr.toLowerCase().includes(countryEn.toLowerCase())) {
      push(`${rawAddr}, ${countryEn}`, 'exact');
    }

    const stripped = stripUnitFromAddress(rawAddr);
    if (stripped && stripped !== rawAddr) {
      push(stripped, 'exact');
      if (countryEn && !stripped.toLowerCase().includes(countryEn.toLowerCase())) {
        push(`${stripped}, ${countryEn}`, 'exact');
      }
    }

    const parts = stripped
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length >= 2) {
      const tail2 = parts.slice(-2).join(', ');
      push(tail2, 'city');
      if (countryEn && !tail2.toLowerCase().includes(countryEn.toLowerCase())) {
        push(`${parts.slice(-1)[0]}, ${countryEn}`, 'city');
      }
    }
    if (parts.length >= 3) {
      push(parts.slice(-3).join(', '), 'city');
    }
  } else if (customer.company && countryEn) {
    push(`${customer.company}, ${countryEn}`, 'city');
  }

  return out;
}

function formatPhotonProperties(props = {}) {
  return [props.name, props.street, props.housenumber, props.city || props.town || props.state, props.postcode, props.country]
    .filter(Boolean)
    .join(', ');
}

export async function geocodeAddressQuery(query, { fetchImpl = globalThis.fetch, timeoutMs = 8000 } = {}) {
  const clean = normalizeAddressText(query);
  if (!clean || typeof fetchImpl !== 'function') return null;

  // 1) OpenStreetMap Nominatim
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const nomUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&addressdetails=1&q=${encodeURIComponent(clean)}`;
    const res = await fetchImpl(nomUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'CardOutreach/1.0 (company-location-mapper)',
        'Accept-Language': 'en,zh-CN',
        Accept: 'application/json',
      },
    }).finally(() => clearTimeout(timer));

    if (res && res.ok) {
      const arr = await res.json();
      if (Array.isArray(arr) && arr.length > 0) {
        const hit = arr[0];
        const lat = Number(hit.lat);
        const lng = Number(hit.lon ?? hit.lng);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          return {
            lat,
            lng,
            formatted_address: String(hit.display_name || clean).trim(),
            source: 'nominatim',
          };
        }
      }
    }
  } catch {
    // fallback to Photon
  }

  // 2) Photon (Komoot OpenStreetMap geocoder)
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const photonUrl = `https://photon.komoot.io/api/?limit=1&q=${encodeURIComponent(clean)}`;
    const res = await fetchImpl(photonUrl, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    }).finally(() => clearTimeout(timer));

    if (res && res.ok) {
      const data = await res.json();
      const feat = Array.isArray(data?.features) ? data.features[0] : null;
      const coords = feat?.geometry?.coordinates;
      if (Array.isArray(coords) && coords.length >= 2) {
        const lng = Number(coords[0]);
        const lat = Number(coords[1]);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          return {
            lat,
            lng,
            formatted_address: formatPhotonProperties(feat.properties) || clean,
            source: 'photon',
          };
        }
      }
    }
  } catch {
    // ignore network failure
  }

  return null;
}

export async function resolveCustomerGeoLocation(
  customer = {},
  { countryInfo = null, customQuery = '', fetchImpl = globalThis.fetch, allowNetwork = true } = {}
) {
  const candidates = buildAddressCandidates(customer, countryInfo, customQuery);

  if (allowNetwork && candidates.length) {
    for (const cand of candidates) {
      const hit = await geocodeAddressQuery(cand.query, { fetchImpl });
      if (hit && Number.isFinite(Number(hit.lat)) && Number.isFinite(Number(hit.lng))) {
        return {
          lat: Number(hit.lat),
          lng: Number(hit.lng),
          formatted_address: hit.formatted_address || cand.query,
          query_used: cand.query,
          precision: cand.precision,
          source: hit.source || 'nominatim',
        };
      }
    }
  }

  const code = String(countryInfo?.country_code || customer.country_code || customer.country || '')
    .trim()
    .toUpperCase();
  if (code && COUNTRY_CENTERS[code]) {
    const center = COUNTRY_CENTERS[code];
    return {
      lat: center.lat,
      lng: center.lng,
      formatted_address: countryInfo?.country_name || center.label,
      query_used: customQuery || normalizeAddressText(customer.address || '') || center.label,
      precision: 'country_center',
      source: 'country_fallback',
    };
  }

  return null;
}

export function buildExternalMapLinks(customer = {}, geo = null, countryInfo = null) {
  const meta = countryInfo?.country_code
    ? getCountryMeta(countryInfo.country_code, countryInfo.country_name)
    : null;
  const countryEn = meta && meta.code !== 'UNKNOWN' && meta.code !== 'OTHER' ? meta.en : '';
  const searchQuery = [customer.address, !customer.address ? customer.company : '', !customer.address ? countryEn : '']
    .map((s) => String(s || '').trim())
    .filter(Boolean)
    .join(', ');

  const hasExactCoords =
    geo &&
    Number.isFinite(Number(geo.lat)) &&
    Number.isFinite(Number(geo.lng)) &&
    geo.precision !== 'country_center';

  const coordPair = hasExactCoords ? `${Number(geo.lat).toFixed(6)},${Number(geo.lng).toFixed(6)}` : '';
  const gQuery = searchQuery || coordPair;

  return {
    googleMaps: gQuery ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(gQuery)}` : '',
    openStreetMap: hasExactCoords
      ? `https://www.openstreetmap.org/?mlat=${Number(geo.lat).toFixed(6)}&mlon=${Number(geo.lng).toFixed(6)}#map=15/${Number(geo.lat).toFixed(6)}/${Number(geo.lng).toFixed(6)}`
      : gQuery
        ? `https://www.openstreetmap.org/search?query=${encodeURIComponent(gQuery)}`
        : '',
    bingMaps: gQuery ? `https://www.bing.com/maps?q=${encodeURIComponent(gQuery)}` : '',
    amap: gQuery ? `https://ditu.amap.com/search?query=${encodeURIComponent(gQuery)}` : '',
    appleMaps: hasExactCoords
      ? `https://maps.apple.com/?ll=${coordPair}&q=${encodeURIComponent(customer.company || customer.name || 'Company')}`
      : gQuery
        ? `https://maps.apple.com/?q=${encodeURIComponent(gQuery)}`
        : '',
  };
}
