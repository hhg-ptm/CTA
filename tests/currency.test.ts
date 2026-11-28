import { describe, it, expect, beforeEach, vi } from 'vitest';

// Mock localStorage for Node.js environment - must be set before imports
const localStorageMock = (() => {
  let store: Record<string, string> = {};
  return {
    getItem: (key: string) => store[key] || null,
    setItem: (key: string, value: string) => {
      store[key] = value;
    },
    removeItem: (key: string) => {
      delete store[key];
    },
    clear: () => {
      store = {};
    },
  };
})();

global.localStorage = localStorageMock as Storage;

// Import after mock is set up
import { getCurrencySystem, resetCurrencyForTesting } from '../src/economy/currency';

describe('CurrencySystem', () => {
  beforeEach(() => {
    // Reset singleton before each test
    localStorage.clear();
    resetCurrencyForTesting();
  });

  it('initializes with zero balance', () => {
    const currency = getCurrencySystem();
    expect(currency.getBalance()).toBe(0);
    expect(currency.getBank()).toBe(0);
  });

  it('modifies balance correctly', () => {
    const currency = getCurrencySystem();
    
    currency.modifyBalance(100, 'test income');
    expect(currency.getBalance()).toBe(100);
    
    currency.modifyBalance(-30, 'test expense');
    expect(currency.getBalance()).toBe(70);
  });

  it('prevents negative balance', () => {
    const currency = getCurrencySystem();
    
    currency.modifyBalance(-50, 'overdraft attempt');
    expect(currency.getBalance()).toBe(0);
  });

  it('handles spend operation', () => {
    const currency = getCurrencySystem();
    
    currency.modifyBalance(100, 'test');
    
    const canAfford = currency.canAfford(50);
    expect(canAfford).toBe(true);
    
    const spent = currency.spend(50, 'purchase');
    expect(spent).toBe(true);
    expect(currency.getBalance()).toBe(50);
    
    const cannotAfford = currency.spend(100, 'expensive purchase');
    expect(cannotAfford).toBe(false);
    expect(currency.getBalance()).toBe(50);
  });

  it('handles bank operations', () => {
    const currency = getCurrencySystem();
    
    currency.modifyBalance(500, 'income');
    currency.deposit(200, 'savings');
    
    expect(currency.getBalance()).toBe(300);
    expect(currency.getBank()).toBe(200);
    
    currency.withdraw(100);
    expect(currency.getBalance()).toBe(400);
    expect(currency.getBank()).toBe(100);
  });

  it('calculates total wealth correctly', () => {
    const currency = getCurrencySystem();
    
    currency.modifyBalance(150, 'cash');
    // deposit() deducts from balance and adds to bank
    // So we need enough balance to deposit 350
    currency.modifyBalance(350, 'more cash');
    currency.deposit(350, 'bank');
    
    // balance = 150, bank = 350, total = 500
    expect(currency.getTotal()).toBe(500);
  });

  it('persists balance to localStorage', () => {
    const currency1 = getCurrencySystem();
    currency1.modifyBalance(250, 'test save');
    
    // The data should be in localStorage
    const stored = localStorage.getItem('caceres-criminal-currency');
    expect(stored).not.toBeNull();
    
    const parsed = JSON.parse(stored!);
    expect(parsed.balance).toBe(250);
  });

  it('tracks events for auditing', () => {
    const currency = getCurrencySystem();
    
    currency.modifyBalance(100, 'delivery');
    currency.spend(40, 'fuel');
    currency.deposit(30, 'parking');
    
    const events = currency.getEvents(10);
    expect(events.length).toBeGreaterThan(0);
    expect(events[0].type).toBe('add');
    expect(events[0].source).toBe('delivery');
  });
});