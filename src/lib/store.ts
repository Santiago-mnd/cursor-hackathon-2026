import { FIREBASE_SERVICE_ACCOUNT } from 'astro:env/server';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { sessionMode } from './access';
import type { Charge } from './charge';
import { ChargeLimitError, admitCharge, normalizeUsage, releaseCharge, type VendorUsage } from './limits';
import type { PeyEvent } from './webhook';
import { toStoredEvent } from './webhook-event';

export interface ChargeStore {
  reserve(vendorId: string, chargeId: string, now: number, expiresAt: number): Promise<void>;
  release(vendorId: string, chargeId: string): Promise<void>;
  save(charge: Charge): Promise<void>;
  get(id: string): Promise<Charge | null>;
  findByPeyRef(peyRef: string): Promise<Charge | null>;
  markPaid(id: string, paidAt: number): Promise<void>;
  listSince(vendorId: string, since: number): Promise<Charge[]>;
  hasEvent(eventId: string): Promise<boolean>;
  recordEvent(eventId: string, event: PeyEvent): Promise<void>;
}

class FirestoreStore implements ChargeStore {
  constructor(private readonly db: Firestore) {}

  private usage(vendorId: string) {
    return this.db.collection('vendorLimits').doc(vendorId);
  }

  async reserve(vendorId: string, chargeId: string, now: number, expiresAt: number) {
    const ref = this.usage(vendorId);
    await this.db.runTransaction(async (transaction) => {
      const snap = await transaction.get(ref);
      const admission = admitCharge(normalizeUsage(snap.data()), chargeId, now, expiresAt);
      if (!admission.ok) throw new ChargeLimitError(admission.reason);
      transaction.set(ref, admission.usage);
    });
  }

  async release(vendorId: string, chargeId: string) {
    const ref = this.usage(vendorId);
    await this.db.runTransaction(async (transaction) => {
      const snap = await transaction.get(ref);
      if (!snap.exists) return;
      transaction.set(ref, releaseCharge(normalizeUsage(snap.data()), chargeId));
    });
  }

  async save(charge: Charge) {
    await this.db.collection('charges').doc(charge.id).set(charge);
  }

  async get(id: string) {
    const snap = await this.db.collection('charges').doc(id).get();
    return snap.exists ? (snap.data() as Charge) : null;
  }

  async findByPeyRef(peyRef: string) {
    const snap = await this.db.collection('charges').where('peyRef', '==', peyRef).limit(1).get();
    return snap.empty ? null : (snap.docs[0]!.data() as Charge);
  }

  async markPaid(id: string, paidAt: number) {
    const ref = this.db.collection('charges').doc(id);
    await this.db.runTransaction(async (transaction) => {
      const snap = await transaction.get(ref);
      if (!snap.exists || snap.get('status') === 'paid') return;
      transaction.update(ref, { status: 'paid', paidAt });
      const vendorId: unknown = snap.get('vendorId');
      if (typeof vendorId === 'string' && vendorId !== '' && !vendorId.includes('/')) {
        transaction.set(this.usage(vendorId), { open: { [id]: FieldValue.delete() } }, { merge: true });
      }
    });
  }

  async listSince(vendorId: string, since: number) {
    const snap = await this.db
      .collection('charges')
      .where('vendorId', '==', vendorId)
      .where('createdAt', '>=', since)
      .orderBy('createdAt', 'desc')
      .limit(100)
      .get();
    return snap.docs.map((doc) => doc.data() as Charge);
  }

  async hasEvent(eventId: string) {
    const snap = await this.db.collection('webhookEvents').doc(eventId).get();
    return snap.exists;
  }

  async recordEvent(eventId: string, event: PeyEvent) {
    await this.db.collection('webhookEvents').doc(eventId).set({ event: toStoredEvent(event), receivedAt: Date.now() });
  }
}

class MemoryStore implements ChargeStore {
  private charges = new Map<string, Charge>();
  private events = new Set<string>();
  private usage = new Map<string, VendorUsage>();

  async reserve(vendorId: string, chargeId: string, now: number, expiresAt: number) {
    const admission = admitCharge(this.usage.get(vendorId) ?? { attempts: [], open: {} }, chargeId, now, expiresAt);
    if (!admission.ok) throw new ChargeLimitError(admission.reason);
    this.usage.set(vendorId, admission.usage);
  }

  async release(vendorId: string, chargeId: string) {
    const current = this.usage.get(vendorId);
    if (current) this.usage.set(vendorId, releaseCharge(current, chargeId));
  }

  async save(charge: Charge) {
    this.charges.set(charge.id, { ...charge });
  }

  async get(id: string) {
    return this.charges.get(id) ?? null;
  }

  async findByPeyRef(peyRef: string) {
    return [...this.charges.values()].find((charge) => charge.peyRef === peyRef) ?? null;
  }

  async markPaid(id: string, paidAt: number) {
    const charge = this.charges.get(id);
    if (!charge || charge.status === 'paid') return;
    this.charges.set(id, { ...charge, status: 'paid', paidAt });
    await this.release(charge.vendorId, id);
  }

  async listSince(vendorId: string, since: number) {
    return [...this.charges.values()]
      .filter((charge) => charge.vendorId === vendorId && charge.createdAt >= since)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  async hasEvent(eventId: string) {
    return this.events.has(eventId);
  }

  async recordEvent(eventId: string) {
    this.events.add(eventId);
  }
}

const mode = sessionMode(Boolean(FIREBASE_SERVICE_ACCOUNT), import.meta.env.DEV);

let store: ChargeStore | undefined;

export async function getStore(): Promise<ChargeStore> {
  if (store) return store;
  if (FIREBASE_SERVICE_ACCOUNT) {
    const { db } = await import('./firebase/admin');
    store = new FirestoreStore(db);
  } else if (mode === 'local') {
    store = new MemoryStore();
  } else {
    throw new Error('Falta FIREBASE_SERVICE_ACCOUNT fuera de desarrollo local');
  }
  return store;
}

export const usingMemoryStore = mode === 'local';
