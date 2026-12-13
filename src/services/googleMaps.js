import AsyncStorage from '@react-native-async-storage/async-storage';
import { isClinicOpenNow } from '../utils/clinicHours';

const API_KEY = process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY;
const CACHE_KEY = '@paws_cura_clinics_cache';
const CACHE_EXPIRY_MS = 1000 * 60 * 60 * 24;

export function calculateDistance(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * (Math.PI / 180);
  const dLon = (lon2 - lon1) * (Math.PI / 180);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * (Math.PI / 180)) * Math.cos(lat2 * (Math.PI / 180)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function refreshCachedClinicStatuses(clinics, userLat, userLon) {
  const now = new Date();
  return (clinics || [])
    .map((c) => {
      const cLat = Number(c.coordinates?.latitude || 0);
      const cLon = Number(c.coordinates?.longitude || 0);
      const distanceKm = calculateDistance(userLat, userLon, cLat, cLon);
      const liveIsOpen = isClinicOpenNow(c, now);
      return {
        ...c,
        isOpen: liveIsOpen,
        distanceKm,
        distance: `${distanceKm.toFixed(1)} km away`,
      };
    })
    .sort((a, b) => a.distanceKm - b.distanceKm);
}

export async function getNearbyVeterinarians(latitude, longitude) {
  if (!API_KEY) {
    console.warn('Google Maps API key is missing.');
    return [];
  }

  try {
    const cachedDataStr = await AsyncStorage.getItem(CACHE_KEY);
    if (cachedDataStr) {
      const cached = JSON.parse(cachedDataStr);
      const isExpired = Date.now() - cached.timestamp > CACHE_EXPIRY_MS;
      const distanceSinceLast = calculateDistance(latitude, longitude, cached.lat, cached.lon);

      if (!isExpired && distanceSinceLast < 5 && Array.isArray(cached.data)) {
        return refreshCachedClinicStatuses(cached.data, latitude, longitude);
      }
    }

    const url = `https://maps.googleapis.com/maps/api/place/nearbysearch/json?location=${latitude},${longitude}&rankby=distance&type=veterinary_care&key=${API_KEY}`;

    const response = await fetch(url);
    const data = await response.json();

    if (data.status !== 'OK' && data.status !== 'ZERO_RESULTS') {
      throw new Error(`Google Maps API error: ${data.status} - ${data.error_message || ''}`);
    }

    const formattedData = formatGoogleResponse(data.results || [], latitude, longitude);

    await AsyncStorage.setItem(
      CACHE_KEY,
      JSON.stringify({
        timestamp: Date.now(),
        lat: latitude,
        lon: longitude,
        data: formattedData,
      })
    );

    return formattedData;
  } catch (error) {
    console.error('Error fetching clinics from Google Maps:', error);
    throw error;
  }
}

function formatGoogleResponse(results, userLat, userLon) {
  return results.map((place) => {
    const clinicLat = place.geometry?.location?.lat || 0;
    const clinicLon = place.geometry?.location?.lng || 0;
    const distanceKm = calculateDistance(userLat, userLon, clinicLat, clinicLon);

    const isOpen =
      typeof place.opening_hours?.open_now === 'boolean'
        ? place.opening_hours.open_now
        : null;

    return {
      id: place.place_id,
      name: place.name || 'Veterinary Clinic',
      emoji: '🏥',
      address: place.vicinity || 'Address unavailable',
      distance: `${distanceKm.toFixed(1)} km away`,
      distanceKm,
      rating: place.rating ?? null,
      reviewCount: place.user_ratings_total ?? 0,
      isOpen,
      hours: null,
      openDays: null,
      phone: null,
      schedule: [],
      specialties: [],
      reviews: [],
      coordinates: { latitude: clinicLat, longitude: clinicLon },
    };
  });
}
