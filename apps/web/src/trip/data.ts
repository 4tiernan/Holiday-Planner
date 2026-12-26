import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { START_ID, localDate, type Itinerary, type Money, type PackingItem, type Participant, type Photo, type Trip, type TripDocument, type User, type Weather } from '@hp/shared';
import { useEffect, useSyncExternalStore } from 'react';
import { useOutletContext } from 'react-router';
import { api } from '../api.ts';
import { load } from '../offline/net.ts';

export interface TripContext { trip: Trip; user: User; canEdit: boolean }
export const useTrip = () => useOutletContext<TripContext>();

export const itineraryKey = (tripId: string) => ['trips', tripId, 'itinerary'];
export const useItinerary = (tripId: string) =>
  useQuery({ queryKey: itineraryKey(tripId), queryFn: () => load<Itinerary>(`/trips/${tripId}/itinerary`) });

const tripQuery = <T,>(part: string) => (tripId: string) =>
  // eslint-disable-next-line react-hooks/rules-of-hooks
  useQuery({ queryKey: ['trips', tripId, part], queryFn: () => load<T>(`/trips/${tripId}/${part}`) });
export const useDocuments = tripQuery<TripDocument[]>('documents');
export const useMoney = tripQuery<Money>('expenses');
export const useParticipants = tripQuery<Participant[]>('participants');
export const usePacking = tripQuery<PackingItem[]>('packing');
export const usePhotos = tripQuery<Photo[]>('photos');

/** The place at either end of a leg. */
export const legEnd = (it: Itinerary, id: string) => (id === START_ID ? it.start : it.stops.find((s) => s.id === id)) ?? undefined;

/** Refetches only when a stop's place or date changes. */
export function useWeather(tripId: string, itinerary: Itinerary | undefined) {
  const where = itinerary?.stops.filter((s) => s.lat !== null).map((s) => `${s.id}${s.lat},${s.lng}${localDate(s.arriveAt, s.tz)}`).join();
  return useQuery({
    queryKey: ['weather', tripId, where],
    enabled: Boolean(where),
    staleTime: 30 * 60_000,
    placeholderData: (old: Record<string, Weather> | undefined) => old,
    queryFn: () => load<Record<string, Weather>>(`/trips/${tripId}/weather`, 90_000),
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
    const refresh = () => void qc.invalidateQueries({ queryKey: ['trips', tripId] });
    let opened = false;
    let source: EventSource;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      source = new EventSource(`/api/trips/${tripId}/events`);
      source.onmessage = refresh;
      source.onopen = () => {
        if (opened) refresh(); // reconnected: catch up on anything missed
        opened = true;
      };
      // The browser retries dropped connections itself, but gives up after an error page from the tunnel.
      source.onerror = () => { if (source.readyState === EventSource.CLOSED) retry = setTimeout(connect, 15_000); };
    };
    connect();
    return () => { clearTimeout(retry); source.close(); };
  }, [qc, tripId]);
}

const wide = matchMedia('(min-width: 1024px)');
export const useIsDesktop = () =>
  useSyncExternalStore((fn) => { wide.addEventListener('change', fn); return () => wide.removeEventListener('change', fn); }, () => wide.matches);
