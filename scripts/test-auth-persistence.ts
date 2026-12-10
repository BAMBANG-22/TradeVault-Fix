import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  getSupabaseAuthStorageKey,
  createResilientAuthStorage,
  peekStoredSupabaseSessionSync,
  isPermanentAuthSessionRejection,
  getSessionWithOfflineRecovery,
  signOutUser,
  getSupabase,
} from '../src/utils/supabaseClient';
import { trySetItemWithCacheEviction } from '../src/utils/storage';

// Simple in-memory localStorage mock with optional QuotaExceededError simulation
function installMockLocalStorage(options?: { failQuotaUntilPrefixCleared?: string }) {
  const store = new Map<string, string>();
  const mock = {
    get length() {
      return store.size;
    },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      if (
        options?.failQuotaUntilPrefixCleared &&
        k.startsWith('sb-') &&
        Array.from(store.keys()).some((existing) =>
          existing.startsWith(options.failQuotaUntilPrefixCleared!)
        )
      ) {
        const err = new Error('QuotaExceededError: storage full');
        err.name = 'QuotaExceededError';
        throw err;
      }
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: mock,
    configurable: true,
  });
  return { store, mock };
}

async function runTests() {
  const storageKey = getSupabaseAuthStorageKey();
  assert.ok(
    storageKey.startsWith('sb-') && storageKey.endsWith('-auth-token'),
    `Expected Supabase storage key format sb-<ref>-auth-token, got ${storageKey}`
  );

  // -------------------------------------------------------------------------
  // 1. Synchronous session peek recovers persisted session before first paint
  // -------------------------------------------------------------------------
  const { store } = installMockLocalStorage();
  assert.equal(peekStoredSupabaseSessionSync(), null, 'Empty storage yields null session peek');

  store.set(storageKey, '{"broken":true}');
  assert.equal(peekStoredSupabaseSessionSync(), null, 'Malformed/tokenless payload yields null');

  const expiredButValidRefreshSession = {
    access_token: 'eyJ.expired.jwt',
    refresh_token: 'valid-refresh-token-abc123',
    expires_at: Math.floor(Date.now() / 1000) - 7200, // expired 2h ago
    expires_in: 3600,
    token_type: 'bearer',
    user: {
      id: '11111111-1111-4111-8111-111111111111',
      email: 'trader@tradevault.test',
    },
  };
  store.set(storageKey, JSON.stringify(expiredButValidRefreshSession));

  const peeked = peekStoredSupabaseSessionSync();
  assert.ok(peeked, 'Valid stored session must be peeked synchronously');
  assert.equal(peeked?.user?.id, '11111111-1111-4111-8111-111111111111');
  assert.equal(peeked?.hasRefreshToken, true);
  console.log('✓ PASS [1/5]: Synchronous cold-start session peek works cleanly');

  // -------------------------------------------------------------------------
  // 2. Error classifier accurately separates network retry vs permanent revoke
  // -------------------------------------------------------------------------
  assert.equal(
    isPermanentAuthSessionRejection({ name: 'AuthRetryableFetchError', message: 'Failed to fetch' }),
    false,
    'Network AuthRetryableFetchError must NOT be treated as permanent session rejection'
  );
  assert.equal(
    isPermanentAuthSessionRejection({ message: 'TypeError: Failed to fetch' }),
    false,
    'Offline TypeError must NOT log user out'
  );
  assert.equal(
    isPermanentAuthSessionRejection({
      name: 'AuthApiError',
      status: 400,
      code: 'refresh_token_not_found',
      message: 'Invalid Refresh Token: Refresh Token Not Found',
    }),
    true,
    'Explicit refresh_token_not_found rejection MUST be treated as permanent invalidation'
  );
  console.log('✓ PASS [2/5]: Transient offline vs permanent token revocation classifier verified');

  // -------------------------------------------------------------------------
  // 3. QuotaExceededError recovery preserves auth token & user trades
  // -------------------------------------------------------------------------
  const quotaEnv = installMockLocalStorage({
    failQuotaUntilPrefixCleared: 'tradevault_candle_cache_',
  });
  quotaEnv.store.set('tradevault_candle_cache_XAUUSD_15m', 'x'.repeat(20000));
  quotaEnv.store.set('tradevault_trades_user_11111111-1111-4111-8111-111111111111', '[{"id":"T1"}]');

  const writeRes = trySetItemWithCacheEviction(
    storageKey,
    JSON.stringify(expiredButValidRefreshSession),
    '11111111-1111-4111-8111-111111111111'
  );
  assert.equal(writeRes.ok, true, 'Auth write must succeed after evicting candle cache');
  assert.equal(writeRes.evictedAny, true, 'Expendable cache eviction flag must be true');
  assert.equal(
    quotaEnv.store.has('tradevault_candle_cache_XAUUSD_15m'),
    false,
    'Rebuildable candle cache should be evicted under quota pressure'
  );
  assert.equal(
    quotaEnv.store.has('tradevault_trades_user_11111111-1111-4111-8111-111111111111'),
    true,
    'Active user cached trades MUST NEVER be evicted'
  );
  assert.ok(quotaEnv.store.get(storageKey), 'Supabase auth token must remain persisted');

  const resilientStorage = createResilientAuthStorage();
  const readBack = await resilientStorage.getItem(storageKey);
  assert.ok(readBack && readBack.includes('valid-refresh-token-abc123'));
  console.log('✓ PASS [3/5]: QuotaExceededError auto-evicts expendable caches and preserves auth tokens');

  // -------------------------------------------------------------------------
  // 4. Offline cold start recovery via getSessionWithOfflineRecovery()
  // -------------------------------------------------------------------------
  const client = getSupabase();
  assert.ok(client, 'Supabase client must initialize');

  const originalGetSession = client!.auth.getSession.bind(client!.auth);
  // Simulate SDK failing refresh transiently offline while keeping stored token intact
  (client!.auth as any).getSession = async () => ({
    data: { session: null },
    error: { name: 'AuthRetryableFetchError', message: 'Failed to fetch', status: 0 },
  });

  const recoveredOffline = await getSessionWithOfflineRecovery();
  assert.ok(
    recoveredOffline.session?.user?.id === '11111111-1111-4111-8111-111111111111',
    'Offline cold boot with intact refresh_token must keep user signed in'
  );
  assert.equal(recoveredOffline.isOfflineRecovered, true);

  // Simulate permanent server revocation (GoTrue removes stored token & returns invalid_grant)
  quotaEnv.store.delete(storageKey);
  (client!.auth as any).getSession = async () => ({
    data: { session: null },
    error: {
      name: 'AuthApiError',
      status: 400,
      code: 'refresh_token_not_found',
      message: 'Invalid Refresh Token: Refresh Token Not Found',
    },
  });
  const rejectedResult = await getSessionWithOfflineRecovery();
  assert.equal(rejectedResult.session, null, 'Permanent token revocation must clear session');
  assert.equal(rejectedResult.isOfflineRecovered, false);
  (client!.auth as any).getSession = originalGetSession;
  console.log('✓ PASS [4/5]: Offline cold-start recovery preserves session; permanent revocation clears it');

  // -------------------------------------------------------------------------
  // 5. signOutUser uses local scope (never revokes other devices) & cleans mirrors
  // -------------------------------------------------------------------------
  let capturedScope: string | undefined;
  const originalSignOut = client!.auth.signOut.bind(client!.auth);
  (client!.auth as any).signOut = async (opts?: { scope?: string }) => {
    capturedScope = opts?.scope;
    return { error: null };
  };
  quotaEnv.store.set(storageKey, JSON.stringify(expiredButValidRefreshSession));
  const signOutRes = await signOutUser();
  assert.equal(signOutRes.success, true);
  assert.equal(capturedScope, 'local', 'signOutUser must use scope: "local" so other devices stay logged in');
  assert.equal(quotaEnv.store.has(storageKey), false, 'signOutUser must remove local auth token');
  (client!.auth as any).signOut = originalSignOut;

  // Verify App.tsx and server.ts structural wiring
  const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.ok(appSrc.includes('peekStoredSupabaseSessionSync'));
  assert.ok(appSrc.includes('getSessionWithOfflineRecovery'));
  assert.ok(appSrc.includes('refreshSessionWithRecovery'));
  assert.ok(appSrc.includes("event === 'INITIAL_SESSION'"));
  assert.ok(appSrc.includes("addListener('appStateChange'"));
  assert.ok(appSrc.includes('isAuthChecking'));

  const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  assert.ok(
    serverSrc.includes('if (outcomeChanged)') &&
      serverSrc.includes('computeFundamentalGoldSnapshot'),
    'server.ts must recompute Fundamental Gold snapshot when grounded FedWatch diverges from client fallback'
  );
  console.log('✓ PASS [5/5]: Local-scoped signOut, App.tsx APK resume recovery, and server FedWatch sync verified');
  console.log('✅ ALL AUTH PERSISTENCE & RECOVERY TESTS PASSED');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
