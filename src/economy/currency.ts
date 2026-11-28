/**
 * Player currency system for Cáceres Criminal economy.
 * All amounts are in euros (€) with integer precision to avoid floating-point issues.
 * Persists to localStorage for save/load continuity.
 */

const STORAGE_KEY = 'caceres-criminal-currency';

export interface CurrencyState {
  readonly balance: number; // in euros
  readonly bank: number; // saved for property purchases
}

interface CurrencyEvent {
  type: 'add' | 'remove' | 'deposit' | 'withdraw';
  amount: number; // positive value
  timestamp: number;
  source?: string; // source descriptor for debugging/auditing
}

export class CurrencySystem {
  private balance = 0;
  private bank = 0;
  private readonly events: CurrencyEvent[] = [];

  constructor() {
    this.load();
  }

  /** Player balance available for spending. */
  getBalance(): number {
    return this.balance;
  }

  /** Banked amount saved for permanent purchases. */
  getBank(): number {
    return this.bank;
  }

  /** Total wealth (balance + bank). */
  getTotal(): number {
    return this.balance + this.bank;
  }

  /** Add or subtract from balance. Amount can be negative for remove. */
  modifyBalance(amount: number, source?: string): number {
    const event: CurrencyEvent = {
      type: amount >= 0 ? 'add' : 'remove',
      amount: Math.abs(amount),
      timestamp: Date.now(),
      source,
    };
    this.balance += amount;
    this.balance = Math.max(0, this.balance); // prevent negative balance
    this.events.push(event);
    this.trimEvents();
    this.save();
    return this.balance;
  }

  /** Add money to bank (for property/vehicle purchases). Deducts from balance. */
  deposit(amount: number, source?: string): number {
    if (amount <= 0) return this.bank;
    // Only deposit what's available in balance
    const actual = Math.min(amount, this.balance);
    this.balance -= actual;
    this.bank += actual;
    if (actual > 0) {
      const event: CurrencyEvent = {
        type: 'deposit',
        amount: actual,
        timestamp: Date.now(),
        source,
      };
      this.events.push(event);
      this.trimEvents();
      this.save();
    }
    return this.bank;
  }

  /** Withdraw from bank to balance (for spending saved money). */
  withdraw(amount: number): number {
    if (amount <= 0) return this.bank;
    const actual = Math.min(amount, this.bank);
    const event: CurrencyEvent = {
      type: 'withdraw',
      amount: actual,
      timestamp: Date.now(),
      source: 'withdraw',
    };
    this.bank -= actual;
    this.balance += actual;
    this.events.push(event);
    this.trimEvents();
    this.save();
    return this.bank;
  }

  /** Check if player can afford an item. */
  canAfford(amount: number): boolean {
    return this.balance >= amount;
  }

  /** Spend money, returns true if successful. */
  spend(amount: number, description?: string): boolean {
    if (!this.canAfford(amount)) return false;
    this.modifyBalance(-amount, description);
    return true;
  }

  /** Get recent events for audit/debugging. */
  getEvents(limit = 10): ReadonlyArray<CurrencyEvent> {
    const start = Math.max(0, this.events.length - limit);
    return this.events.slice(start);
  }

  /** Reset currency (for testing only). */
  reset(): void {
    this.balance = 0;
    this.bank = 0;
    this.events.length = 0;
    localStorage.removeItem(STORAGE_KEY);
  }

  private load(): void {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        const data = JSON.parse(stored);
        this.balance = Number.isInteger(data.balance) ? data.balance : 0;
        this.bank = Number.isInteger(data.bank) ? data.bank : 0;
      }
    } catch {
      // Reset on corrupted data
      this.balance = 0;
      this.bank = 0;
    }
  }

  private save(): void {
    const data: CurrencyState = { balance: this.balance, bank: this.bank };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  }

  private trimEvents(): void {
    // Keep last 100 events to prevent memory growth
    if (this.events.length > 100) {
      this.events.splice(0, 50);
    }
  }
}

// Singleton instance
let _instance: CurrencySystem | null = null;

export function getCurrencySystem(): CurrencySystem {
  if (!_instance) {
    _instance = new CurrencySystem();
  }
  return _instance;
}

export function resetCurrencyForTesting(): void {
  if (_instance) {
    _instance.reset();
  }
  _instance = null;
}
