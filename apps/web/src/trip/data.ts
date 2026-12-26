import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { localDate, type Itinerary, type Trip, type TripDocument, type User, type Weather } from '@hp/shared';
import { useEffect, useSyncExternalStore } from 'react';
import { useOutletContext } from 'react-router';
import { api } from '../api.ts';

export interface TripContext { trip: Trip; user: User; canEdit: boolean }
export const useTrip = () => useOutletContext<TripContext>();

export const itineraryKey = (tripId: string) => ['trips', tripId, 'itinerary'];
export const useItinerary = (tripId: string) =>
  useQuery({ queryKey: itineraryKey(tripId), queryFn: () => api<Itinerary>('GET', `/trips/${tripId}/itinerary`) });

export const useDocuments = (tripId: string) =>
  useQuery({ queryKey: ['trips', tripId, 'documents'], queryFn: () => api<TripDocument[]>('GET', `/trips/${tripId}/documents`) });

/** Refetches only when a stop's place or date changes. */
export function useWeather(tripId: string, itinerary: Itinerary | undefined) {
  const where = itinerary?.stops.filter((s) => s.lat !== null).map((s) => `${s.id}${s.lat},${s.lng}${localDate(s.arriveAt, s.tz)}`).join();
  return useQuery({
    queryKey: ['weather', tripId, where],
    enabled: Boolean(where),
    staleTime: 30 * 60_000,
    placeholderData: (old: Record<string, Weather> | undefined) => old,
    queryFn: () => api<Record<string, Weather>>('GET', `/trips/${tripId}/weather`),
  }).data;
}

/** For the many requests that answer with the whole updated itinerary. */
export function useChange<V = { method: string; path: string; body?: unknown }>(
  tripId: string,
  run?: (v: V) => Promise<Itinerary>,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run ?? ((v: V) => {
      const { method, path, body } = v as { method: string; path: string; body?: unknown };
      return api<Itinerary>(method, `/trips/${tripId}${path}`, body);
    }),
    // An older refetch must not land on top of the newer answer.
    onMutate: () => qc.cancelQueries({ queryKey: itineraryKey(tripId) }),
    onSuccess: (itinerary) => qc.setQueryData(itineraryKey(tripId), itinerary),
  });
}

/** Refreshes this trip whenever anyone changes it. */
export function useLiveUpdates(tripId: string) {
  const qc = useQueryClient();
  useEffect(() => {
    const source = new EventSource(`/api/trips/${tripId}/events`);
    const refresh = () => void qc.invalidateQueries({ queryKey: ['trips', tripId] });
    let opened = false;
    source.onmessage = refresh;
    source.onopen = () => {
      if (opened) refresh(); // reconnected: catch up on anything missed
      opened = true;
    };
    return () => source.close();
  }, [qc, tripId]);
}

const wide = matchMedia('(min-width: 1024px)');
export const useIsDesktop = () =>
  useSyncExternalStore((fn) => { wide.addEventListener('change', fn); return () => wide.removeEventListener('change', fn); }, () => wide.matches);
