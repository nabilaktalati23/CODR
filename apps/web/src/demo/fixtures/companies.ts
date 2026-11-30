import type { Company } from '../../api/demo/types';

/* DEMO DATA — every company and person below is fictional, and every e-mail uses the reserved `.example` domain (it can never
   belong to anyone). Only `src/api` may import this file (a test enforces it). Dates are fixed so tests and screenshots are stable. */

/** «Today» of the demo world. Statuses below are consistent with it. */
export const DEMO_TODAY = '2026-11-06';

export const COMPANY_FIXTURES: Company[] = [
  { id: 'c-001', name: 'Atlas Yazılım', status: 'active', subscriptionStart: '2026-01-15', subscriptionEnd: '2027-01-15', seatCap: 12, seatsUsed: 9, owner: { name: 'Ayşe Tan', email: 'ayse@atlas.example', state: 'active' }, language: 'tr', createdAt: '2026-01-10' },
  { id: 'c-002', name: 'Bosphorus Digital', status: 'active', subscriptionStart: '2026-03-01', subscriptionEnd: '2026-11-30', seatCap: 15, seatsUsed: 15, owner: { name: 'Cem Yıldız', email: 'cem@bosphorus.example', state: 'active' }, language: 'en', createdAt: '2026-02-24' },
  { id: 'c-003', name: 'Nile Studio', status: 'active', subscriptionStart: '2026-05-10', subscriptionEnd: '2026-12-10', seatCap: 8, seatsUsed: 5, owner: { name: 'Nour Haddad', email: 'nour@nile.example', state: 'active' }, language: 'ar', createdAt: '2026-05-02' },
  { id: 'c-004', name: 'Kuzey Bilişim', status: 'frozen', subscriptionStart: '2025-12-01', subscriptionEnd: '2026-12-01', seatCap: 10, seatsUsed: 7, owner: { name: 'Mehmet Kaya', email: 'mehmet@kuzey.example', state: 'active' }, language: 'tr', createdAt: '2025-11-20' },
  { id: 'c-005', name: 'Pixel Atölye', status: 'expired', subscriptionStart: '2025-09-01', subscriptionEnd: '2026-09-01', seatCap: 6, seatsUsed: 4, owner: { name: 'Selin Demir', email: 'selin@pixel.example', state: 'active' }, language: 'tr', createdAt: '2025-08-25' },
  { id: 'c-006', name: 'Delta Works', status: 'active', subscriptionStart: '2026-09-15', subscriptionEnd: '2027-09-15', seatCap: 5, seatsUsed: 1, owner: { name: 'Omar Said', email: 'omar@delta.example', state: 'invited' }, language: 'en', createdAt: '2026-11-03' },
  { id: 'c-007', name: 'Ege Teknoloji', status: 'active', subscriptionStart: '2026-02-01', subscriptionEnd: '2026-11-20', seatCap: 14, seatsUsed: 11, owner: { name: 'Burak Çelik', email: 'burak@ege.example', state: 'active' }, language: 'tr', createdAt: '2026-01-28' },
];
