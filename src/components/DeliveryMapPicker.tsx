import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  Map as GoogleMap,
  type MapMouseEvent,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  AlertCircle,
  Edit3,
  Loader2,
  LocateFixed,
  MapPin,
  Search,
  Store,
  X,
} from 'lucide-react';
import { restaurantConfig } from '../data/restaurant';
import type { DeliveryLocation, LatLngPoint } from '../types/menu';
import { decodePolyline, formatCoordinates } from '../utils/delivery';
import { DeliveryClientError, reverseGeocodeLocation } from '../utils/deliveryApi';

const DEFAULT_FALLBACK_CENTER: LatLngPoint = { lat: 26.35, lng: 92.68 };

interface DeliveryMapPickerProps {
  hasApiKey: boolean;
  originCoords: LatLngPoint | null;
  originError: string | null;
  selectedLocation: DeliveryLocation | null;
  encodedPolyline: string | null;
  onSelectLocation: (location: DeliveryLocation) => void;
  onClearLocation: () => void;
}

function triggerQuotaBannerIfNeeded(err: unknown): void {
  const msg = err instanceof Error ? err.message : String(err);
  if (
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('OVER_QUERY_LIMIT') ||
    msg.includes('429')
  ) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
}

interface RouteOverlayProps {
  originCoords: LatLngPoint | null;
  destinationCoords: LatLngPoint | null;
  encodedPolyline: string | null;
}

function RouteOverlay({
  originCoords,
  destinationCoords,
  encodedPolyline,
}: RouteOverlayProps) {
  const map = useMap();
  const coreLib = useMapsLibrary('core');
  const mapsLib = useMapsLibrary('maps');
  const polylineRef = useRef<google.maps.Polyline | null>(null);

  const originLat = originCoords?.lat ?? null;
  const originLng = originCoords?.lng ?? null;
  const destLat = destinationCoords?.lat ?? null;
  const destLng = destinationCoords?.lng ?? null;

  useEffect(() => {
    if (!map || !mapsLib) return;

    if (polylineRef.current) {
      polylineRef.current.setMap(null);
      polylineRef.current = null;
    }

    if (!encodedPolyline) return;

    const path = decodePolyline(encodedPolyline);
    if (path.length < 2) return;

    polylineRef.current = new mapsLib.Polyline({
      path,
      geodesic: true,
      strokeColor: '#E59B3B',
      strokeOpacity: 0.92,
      strokeWeight: 4,
      map,
    });

    return () => {
      if (polylineRef.current) {
        polylineRef.current.setMap(null);
        polylineRef.current = null;
      }
    };
  }, [map, mapsLib, encodedPolyline]);

  useEffect(() => {
    if (!map || !coreLib) return;

    if (
      originLat !== null &&
      originLng !== null &&
      destLat !== null &&
      destLng !== null
    ) {
      const bounds = new coreLib.LatLngBounds();
      bounds.extend({ lat: originLat, lng: originLng });
      bounds.extend({ lat: destLat, lng: destLng });
      if (encodedPolyline) {
        const path = decodePolyline(encodedPolyline);
        for (const pt of path) {
          bounds.extend(pt);
        }
      }
      map.fitBounds(bounds, { top: 44, right: 44, bottom: 44, left: 44 });
    } else if (originLat !== null && originLng !== null) {
      map.panTo({ lat: originLat, lng: originLng });
      map.setZoom(14);
    } else if (destLat !== null && destLng !== null) {
      map.panTo({ lat: destLat, lng: destLng });
      map.setZoom(15);
    }
  }, [map, coreLib, originLat, originLng, destLat, destLng, encodedPolyline]);

  return null;
}

export function DeliveryMapPicker({
  hasApiKey,
  originCoords,
  originError,
  selectedLocation,
  encodedPolyline,
  onSelectLocation,
  onClearLocation,
}: DeliveryMapPickerProps) {
  const placesLib = useMapsLibrary('places');

  const [query, setQuery] = useState(selectedLocation?.address ?? '');
  const [isEditingAddress, setIsEditingAddress] = useState(!selectedLocation);
  const [suggestions, setSuggestions] = useState<
    google.maps.places.AutocompleteSuggestion[]
  >([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [isReverseGeocoding, setIsReverseGeocoding] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [autocompleteError, setAutocompleteError] = useState<string | null>(
    null
  );

  const inputRef = useRef<HTMLInputElement>(null);
  const sessionTokenRef =
    useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const lastFetchedKeyRef = useRef<string | null>(null);
  const reverseAbortRef = useRef<AbortController | null>(null);

  const originLat = originCoords?.lat ?? null;
  const originLng = originCoords?.lng ?? null;

  useEffect(() => {
    if (!isEditingAddress && selectedLocation) {
      setQuery(selectedLocation.address);
    }
  }, [isEditingAddress, selectedLocation]);

  useEffect(() => {
    return () => {
      reverseAbortRef.current?.abort();
    };
  }, []);

  // Debounced Places API (New) autocomplete with session token reuse
  useEffect(() => {
    if (!hasApiKey || !placesLib || !isEditingAddress) return;

    const trimmed = query.trim();
    if (trimmed.length < 2) {
      lastFetchedKeyRef.current = null;
      setSuggestions((prev) => (prev.length > 0 ? [] : prev));
      setAutocompleteError(null);
      setIsSearching(false);
      return;
    }

    if (selectedLocation && trimmed === selectedLocation.address.trim()) {
      setSuggestions([]);
      return;
    }

    const requestKey = `${trimmed}::${originLat ?? ''},${originLng ?? ''}`;
    if (lastFetchedKeyRef.current === requestKey) return;

    let cancelled = false;
    let settled = false;

    const timerId = window.setTimeout(() => {
      if (cancelled) return;
      lastFetchedKeyRef.current = requestKey;

      const { AutocompleteSessionToken, AutocompleteSuggestion } = placesLib;
      if (!sessionTokenRef.current) {
        sessionTokenRef.current = new AutocompleteSessionToken();
      }

      const request: google.maps.places.AutocompleteRequest = {
        input: trimmed,
        sessionToken: sessionTokenRef.current,
        includedRegionCodes: ['in'],
        language: 'en',
        region: 'IN',
      };

      if (originLat !== null && originLng !== null) {
        request.locationBias = {
          center: { lat: originLat, lng: originLng },
          radius: 15000,
        };
      }

      setIsSearching(true);
      setAutocompleteError(null);

      AutocompleteSuggestion.fetchAutocompleteSuggestions(request)
        .then((res) => {
          if (cancelled) return;
          settled = true;
          setSuggestions(res.suggestions ?? []);
          setIsSearching(false);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          settled = true;
          // Keep lastFetchedKeyRef latched to prevent automatic retry loops
          setSuggestions([]);
          setIsSearching(false);
          triggerQuotaBannerIfNeeded(err);
          setAutocompleteError(
            'Address suggestions are temporarily unavailable. You can drop a pin directly on the map or use your current location.'
          );
        });
    }, 280);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
      if (!settled && lastFetchedKeyRef.current === requestKey) {
        lastFetchedKeyRef.current = null;
        setIsSearching(false);
      }
    };
  }, [hasApiKey, placesLib, query, isEditingAddress, originLat, originLng, selectedLocation]);

  const handleSelectSuggestion = useCallback(
    async (suggestion: google.maps.places.AutocompleteSuggestion) => {
      const prediction = suggestion.placePrediction;
      if (!prediction) return;

      setLocationError(null);
      setAutocompleteError(null);
      setIsSearching(true);

      try {
        const place = prediction.toPlace();
        await place.fetchFields({
          fields: ['location', 'formattedAddress', 'displayName', 'id'],
        });

        const location = place.location;
        if (!location) {
          throw new Error('Selected place does not include map coordinates.');
        }

        const lat = location.lat();
        const lng = location.lng();
        const address =
          place.formattedAddress ||
          place.displayName ||
          prediction.text?.text ||
          query.trim();

        // Reset session token after completing selection
        sessionTokenRef.current = null;
        lastFetchedKeyRef.current = null;
        setSuggestions([]);
        setQuery(address);
        setIsEditingAddress(false);

        onSelectLocation({
          address,
          lat,
          lng,
          placeId: place.id ?? undefined,
          source: 'autocomplete',
        });
      } catch (err) {
        triggerQuotaBannerIfNeeded(err);
        setLocationError(
          'Unable to load details for that address. Please try another suggestion or place the pin manually.'
        );
      } finally {
        setIsSearching(false);
      }
    },
    [onSelectLocation, query]
  );

  const resolveCoordsViaServer = useCallback(
    async (coords: LatLngPoint, source: 'geolocation' | 'map_pin') => {
      reverseAbortRef.current?.abort();
      const controller = new AbortController();
      reverseAbortRef.current = controller;

      setLocationError(null);
      setIsReverseGeocoding(true);

      try {
        const result = await reverseGeocodeLocation(coords, controller.signal);
        if (controller.signal.aborted) return;

        sessionTokenRef.current = null;
        lastFetchedKeyRef.current = null;
        setSuggestions([]);
        setQuery(result.address);
        setIsEditingAddress(false);

        onSelectLocation({
          address: result.address,
          lat: result.lat,
          lng: result.lng,
          placeId: result.placeId,
          source,
        });
      } catch (err) {
        if (controller.signal.aborted) return;
        const message =
          err instanceof DeliveryClientError
            ? err.message
            : 'Unable to look up the address for that pin. Please move the pin or search manually.';
        setLocationError(message);
      } finally {
        if (!controller.signal.aborted) {
          setIsReverseGeocoding(false);
        }
      }
    },
    [onSelectLocation]
  );

  // Request geolocation ONLY when the customer taps "Use current location"
  const handleUseCurrentLocation = useCallback(() => {
    setLocationError(null);

    if (!navigator.geolocation) {
      setLocationError(
        'Location services are not supported by this browser. Please search your address or place a pin on the map.'
      );
      return;
    }

    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setIsLocating(false);
        const coords: LatLngPoint = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
        };
        void resolveCoordsViaServer(coords, 'geolocation');
      },
      (geoError) => {
        setIsLocating(false);
        if (geoError.code === geoError.PERMISSION_DENIED) {
          setLocationError(
            'Location permission was denied. Allow location access in your browser settings, or search your address / tap the map to set your delivery pin.'
          );
        } else if (geoError.code === geoError.POSITION_UNAVAILABLE) {
          setLocationError(
            'Your current location is currently unavailable. Please search your address or move the pin on the map.'
          );
        } else {
          setLocationError(
            'Location request timed out. Please try again, search your address, or place the pin manually.'
          );
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 12000,
        maximumAge: 0,
      }
    );
  }, [resolveCoordsViaServer]);

  const handleMapClick = useCallback(
    (event: MapMouseEvent) => {
      const latLng = event.detail.latLng;
      if (!latLng) return;
      void resolveCoordsViaServer(
        { lat: latLng.lat, lng: latLng.lng },
        'map_pin'
      );
    },
    [resolveCoordsViaServer]
  );

  const handleMarkerDragEnd = useCallback(
    (event: google.maps.MapMouseEvent) => {
      const latLng = event.latLng;
      if (!latLng) return;
      void resolveCoordsViaServer(
        { lat: latLng.lat(), lng: latLng.lng() },
        'map_pin'
      );
    },
    [resolveCoordsViaServer]
  );

  const handleEditAddress = () => {
    setIsEditingAddress(true);
    setLocationError(null);
    window.setTimeout(() => {
      inputRef.current?.focus();
    }, 30);
  };

  const handleClearSearch = () => {
    setQuery('');
    setSuggestions([]);
    setLocationError(null);
    setAutocompleteError(null);
    lastFetchedKeyRef.current = null;
    onClearLocation();
    inputRef.current?.focus();
  };

  const defaultCenter = useMemo<LatLngPoint>(() => {
    if (selectedLocation) {
      return { lat: selectedLocation.lat, lng: selectedLocation.lng };
    }
    if (originCoords) return originCoords;
    return DEFAULT_FALLBACK_CENTER;
  }, [selectedLocation, originCoords]);

  const destinationCoords = selectedLocation
    ? { lat: selectedLocation.lat, lng: selectedLocation.lng }
    : null;

  return (
    <div className="space-y-4">
      {/* Fixed Pickup Origin Info */}
      <div className="flex items-start gap-2.5 rounded-xl border border-white/[0.08] bg-[#171717] p-3 text-xs">
        <Store
          className="mt-0.5 h-4 w-4 shrink-0 text-[#E59B3B]"
          aria-hidden="true"
        />
        <div className="min-w-0">
          <p className="font-semibold text-white">Pickup Origin</p>
          <p className="mt-0.5 leading-relaxed text-[#B8B8B8]">
            {restaurantConfig.restaurantAddress}
          </p>
        </div>
      </div>

      {/* Missing API Key Error */}
      {!hasApiKey && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3.5 text-xs leading-relaxed text-rose-200"
        >
          <AlertCircle
            className="mt-0.5 h-4 w-4 shrink-0 text-rose-400"
            aria-hidden="true"
          />
          <p>
            Google Maps API key is missing. Configure{' '}
            <code className="rounded bg-black/30 px-1 py-0.5 text-rose-100">
              VITE_GOOGLE_MAPS_API_KEY
            </code>{' '}
            to enable delivery address lookup and distance calculation.
          </p>
        </div>
      )}

      {/* Selected Address Card OR Autocomplete Search */}
      {!isEditingAddress && selectedLocation ? (
        <div className="rounded-xl border border-[#E59B3B]/35 bg-[#1B1813] p-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-2.5">
              <MapPin
                className="mt-0.5 h-4 w-4 shrink-0 text-[#F5C16C]"
                aria-hidden="true"
              />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#F5C16C]">
                  Delivery Location Selected
                </p>
                <p className="mt-1 text-sm leading-snug text-white">
                  {selectedLocation.address}
                </p>
                <p className="mt-1 text-[11px] text-[#B8B8B8] tabular-nums">
                  Coordinates: {formatCoordinates(selectedLocation.lat, selectedLocation.lng)}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleEditAddress}
              className="inline-flex min-h-[40px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#202020] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:border-[#E59B3B]/50 hover:text-[#F5C16C] whitespace-nowrap"
            >
              <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Edit</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="relative">
            <label
              htmlFor="delivery-address-search"
              className="mb-1.5 block text-xs font-medium text-[#B8B8B8]"
            >
              Search Delivery Address <span className="text-[#E59B3B]">*</span>
            </label>
            <div className="relative flex items-center">
              <Search
                className="pointer-events-none absolute left-3.5 h-4 w-4 text-[#B8B8B8]"
                aria-hidden="true"
              />
              <input
                ref={inputRef}
                id="delivery-address-search"
                type="text"
                value={query}
                disabled={!hasApiKey}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setLocationError(null);
                  setAutocompleteError(null);
                }}
                placeholder="Search street, landmark, or area in Nagaon..."
                autoComplete="off"
                className="min-h-[46px] w-full rounded-xl border border-white/[0.1] bg-[#202020] py-2.5 pr-11 pl-10 text-sm text-white placeholder-[#B8B8B8]/65 transition-colors focus:border-[#E59B3B] focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
              />
              {(isSearching || query.length > 0) && (
                <div className="absolute right-1.5 flex items-center">
                  {isSearching ? (
                    <span className="flex h-10 w-10 items-center justify-center text-[#F5C16C]">
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={handleClearSearch}
                      aria-label="Clear delivery address search"
                      className="inline-flex min-h-[40px] min-w-[40px] cursor-pointer items-center justify-center rounded-lg text-[#B8B8B8] transition-colors hover:bg-white/[0.06] hover:text-white"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Autocomplete Suggestions Dropdown */}
            {suggestions.length > 0 && (
              <ul
                role="listbox"
                aria-label="Address suggestions"
                className="mt-1.5 max-h-52 overflow-y-auto rounded-xl border border-white/[0.12] bg-[#1C1C1C] shadow-[0_16px_40px_rgba(0,0,0,0.65)] divide-y divide-white/[0.06]"
              >
                {suggestions.map((suggestion, idx) => {
                  const prediction = suggestion.placePrediction;
                  if (!prediction) return null;
                  const mainText =
                    prediction.mainText?.text || prediction.text?.text || '';
                  const secondaryText = prediction.secondaryText?.text || '';
                  return (
                    <li key={prediction.placeId ?? `${mainText}-${idx}`}>
                      <button
                        type="button"
                        onClick={() => void handleSelectSuggestion(suggestion)}
                        className="flex min-h-[44px] w-full cursor-pointer items-start gap-2.5 px-3.5 py-2.5 text-left transition-colors hover:bg-[#28241E]"
                      >
                        <MapPin
                          className="mt-0.5 h-4 w-4 shrink-0 text-[#E59B3B]"
                          aria-hidden="true"
                        />
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium text-white">
                            {mainText}
                          </span>
                          {secondaryText && (
                            <span className="block truncate text-xs text-[#B8B8B8]">
                              {secondaryText}
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Use Current Location Button */}
          <button
            type="button"
            disabled={!hasApiKey || isLocating || isReverseGeocoding}
            onClick={handleUseCurrentLocation}
            className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#E59B3B]/40 bg-[#E59B3B]/10 px-4 py-2.5 text-xs font-semibold text-[#F5C16C] transition-colors hover:bg-[#E59B3B]/20 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap"
          >
            {isLocating || isReverseGeocoding ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>
                  {isLocating
                    ? 'Requesting your location...'
                    : 'Finding street address...'}
                </span>
              </>
            ) : (
              <>
                <LocateFixed className="h-4 w-4" aria-hidden="true" />
                <span>Use Current Location</span>
              </>
            )}
          </button>
        </div>
      )}

      {/* Location / Origin / Autocomplete Errors */}
      {(locationError || autocompleteError || originError) && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-100"
        >
          <AlertCircle
            className="mt-0.5 h-4 w-4 shrink-0 text-[#F5C16C]"
            aria-hidden="true"
          />
          <p>{locationError || autocompleteError || originError}</p>
        </div>
      )}

      {/* Interactive Google Map with Movable Pin */}
      {hasApiKey && (
        <div className="space-y-1.5">
          <div className="relative h-64 w-full overflow-hidden rounded-2xl border border-white/[0.1] bg-[#171717] lg:h-[360px]">
            <GoogleMap
              mapId="DEMO_MAP_ID"
              defaultCenter={defaultCenter}
              defaultZoom={14}
              gestureHandling="greedy"
              disableDefaultUI={false}
              streetViewControl={false}
              mapTypeControl={false}
              fullscreenControl={false}
              onClick={handleMapClick}
              internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
              className="h-full w-full"
            >
              <RouteOverlay
                originCoords={originCoords}
                destinationCoords={destinationCoords}
                encodedPolyline={encodedPolyline}
              />

              {originCoords && (
                <AdvancedMarker
                  position={originCoords}
                  title="EMBER & SPICE — Pickup Origin"
                >
                  <div className="flex h-9 w-9 items-center justify-center rounded-full border-2 border-[#0B0B0B] bg-[#E59B3B] text-[#0B0B0B] shadow-lg">
                    <Store className="h-4 w-4" aria-hidden="true" />
                  </div>
                </AdvancedMarker>
              )}

              {destinationCoords && (
                <AdvancedMarker
                  position={destinationCoords}
                  draggable
                  onDragEnd={handleMarkerDragEnd}
                  title="Delivery Location (Drag to adjust)"
                >
                  <div className="flex flex-col items-center">
                    <div className="flex h-9 w-9 items-center justify-center rounded-full border-2 border-white bg-emerald-500 text-white shadow-lg">
                      <MapPin className="h-4 w-4" aria-hidden="true" />
                    </div>
                  </div>
                </AdvancedMarker>
              )}
            </GoogleMap>

            {isReverseGeocoding && (
              <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 inline-flex items-center gap-2 rounded-xl border border-white/[0.12] bg-[#0B0B0B]/90 px-3 py-1.5 text-xs font-medium text-white backdrop-blur-md">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#F5C16C]" aria-hidden="true" />
                <span>Updating address...</span>
              </div>
            )}
          </div>

          <p className="text-[11px] leading-relaxed text-[#B8B8B8]/80">
            Tap anywhere on the map or drag the green pin to fine-tune your exact delivery spot.
          </p>
        </div>
      )}
    </div>
  );
}
