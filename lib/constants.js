// Program ids and public labels used by the analysis.
// Exchange and bridge labels are public labels shown by block explorers; they are a starting
// point, not a guarantee. Each entry keeps where the label comes from.

export const LAMPORTS = 1_000_000_000;
export const WSOL = 'So11111111111111111111111111111111111111112';

export const PROGRAMS = {
  '11111111111111111111111111111111': 'System Program',
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA': 'SPL Token',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb': 'Token-2022',
  'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL': 'Associated Token Account',
  'ComputeBudget111111111111111111111111111111': 'Compute Budget',
  'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s': 'Metaplex Token Metadata',
  'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr': 'Memo',
  'Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo': 'Memo (v1)',
  '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P': 'Pump.fun',
  'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA': 'PumpSwap',
  '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8': 'Raydium AMM v4',
  'CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C': 'Raydium CPMM',
  'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK': 'Raydium CLMM',
  'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4': 'Jupiter v6',
  'LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo': 'Meteora DLMM',
  'Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB': 'Meteora Pools',
  'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc': 'Orca Whirlpool',
  'worm2ZoG2kUd4vFXhvjh93UUH596ayRfgQ2MgjNMTth': 'Wormhole Core',
  'wormDTUJ6AWPNvk59vGQbDvGJmqbDTdgWgAqcLBCgUb': 'Wormhole Token Bridge',
  'src5qyZHqTqecJV4aY6Cb6zDZLMDzrDKKezs22MPHr4': 'deBridge DLN (source)',
  'dst5MGcFPoBeREFAA5E3tU5ij8m5uVYwkzkSAbsLbNo': 'deBridge DLN (destination)',
};

export const TOKEN_PROGRAMS = new Set(['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb']);
export const SYSTEM = '11111111111111111111111111111111';

export const DEX_PROGRAMS = new Set([
  '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P', 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA',
  '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8', 'CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C',
  'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK', 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4',
  'LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo', 'Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB',
  'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc',
]);

export const BRIDGE_PROGRAMS = new Set([
  'worm2ZoG2kUd4vFXhvjh93UUH596ayRfgQ2MgjNMTth', 'wormDTUJ6AWPNvk59vGQbDvGJmqbDTdgWgAqcLBCgUb',
  'src5qyZHqTqecJV4aY6Cb6zDZLMDzrDKKezs22MPHr4', 'dst5MGcFPoBeREFAA5E3tU5ij8m5uVYwkzkSAbsLbNo',
]);

// Exchange wallets: public labels from block explorers (Solscan / Solana Explorer).
// role: hot = withdrawals / operations. Keep `source` and `checked` up to date when editing.
// Activity checked on 16 Dec 2026 (last ~1.5 day of transactions): entries marked `quiet` had almost none.
// Binance rebuilt its hot wallets after the 29 Oct 2026 breach; its new Solana addresses are not published here.
export const EXCHANGES = {
  '5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9': { exchange: 'Binance', role: 'hot wallet', source: 'Libellé public Solscan', checked: '2026-12', quiet: true },
  '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM': { exchange: 'Binance', role: 'hot wallet', source: 'Libellé public Solscan', checked: '2026-12', quiet: true },
  'H8sMJSCQxfKiFTCfDR3DUMLPwcRbM61LGFJ8N4dK3WjS': { exchange: 'Coinbase', role: 'hot wallet', source: 'Libellé public Solscan', checked: '2026-12' },
  'GJRs4FwHtemZ5ZE9x3FNvJ8TMwitKTh21yxdRPqn7npE': { exchange: 'Coinbase', role: 'hot wallet', source: 'Libellé public Solscan', checked: '2026-12' },
  '2AQdpHJ2JpcEgPiATUXjQxA8QmafFegfQwSLWSprPicm': { exchange: 'Coinbase', role: 'hot wallet', source: 'Libellé public Solscan', checked: '2026-12' },
  'FWznbcNXWQuHTawe9RxvQ2LdCENssh12dsznf4RiouN5': { exchange: 'Kraken', role: 'hot wallet', source: 'Libellé public Solscan', checked: '2026-12', quiet: true },
  '5VCwKtCXgCJ6kit5FybXjvriW3xELsFDhYrPSqtJNmcD': { exchange: 'OKX', role: 'hot wallet', source: 'Libellé public Solscan', checked: '2026-12', quiet: true },
  'AC5RDfQFmDS1deWZos921JfqscXdByf8BKHs5ACWjtW2': { exchange: 'Bybit', role: 'hot wallet', source: 'Libellé public Solscan', checked: '2026-12' },
  'ASTyfSima4LLAdDgoFGkgqoKowG1LZFDr9fAQrg7iaJZ': { exchange: 'MEXC', role: 'hot wallet', source: 'Libellé public Solscan', checked: '2026-12' },
  'BmFdpraQhkiDQE6SnfG5omcA1VwzqfXrwtNYBwWTymy6': { exchange: 'KuCoin', role: 'hot wallet', source: 'Libellé public Solscan', checked: '2026-12' },
  'u6PJ8DtQuPFnfmwHbGFULQ4u4EgjDiyYKjVEsynXq2w': { exchange: 'Gate', role: 'hot wallet', source: 'Libellé public Solscan', checked: '2026-12', quiet: true },
  'A77HErqtfN1hLLpvZ9pCtu66FEtM8BveoaKbbMoZ4RiR': { exchange: 'Bitget', role: 'hot wallet', source: 'Libellé public Solscan', checked: '2026-12' },
};

export function labelOf(addr) {
  if (EXCHANGES[addr]) return { kind: 'exchange', name: EXCHANGES[addr].exchange, ...EXCHANGES[addr] };
  if (PROGRAMS[addr]) return { kind: BRIDGE_PROGRAMS.has(addr) ? 'bridge' : 'program', name: PROGRAMS[addr] };
  return null;
}
