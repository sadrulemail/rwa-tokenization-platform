import { loadConfig } from "./config";

describe("loadConfig", () => {
  it("runs locally with no environment", () => {
    const config = loadConfig({});
    expect(config.chainId).toBe(31337);
    expect(config.piiKey).toHaveLength(32);
    expect(config.registrarKey).toMatch(/^0x[0-9a-f]{64}$/);
    expect(config.kycNoticeDays).toBe(30);
    expect(config.apiDocs).toBe(true);
  });

  it("keeps the API reference off in production unless asked", () => {
    const secrets = {
      NODE_ENV: "production",
      PORT: "4000",
      WEB_ORIGIN: "https://app.example.com",
      PUBLIC_API_URL: "https://api.example.com",
      DATABASE_URL: "postgres://u:p@db:5432/rwa",
      INDEXER_SCHEMA: "indexer",
      CHAIN_ID: "421614",
      RPC_URL: "https://rpc.example.com",
      JWT_SECRET: "x".repeat(40),
      JWT_TTL: "8h",
      PII_ENCRYPTION_KEY: "a".repeat(64),
      REGISTRAR_PRIVATE_KEY: `0x${"1".repeat(64)}`,
      KYC_VALIDITY_DAYS: "365",
    };
    expect(loadConfig(secrets).apiDocs).toBe(false);
    expect(loadConfig({ ...secrets, API_DOCS: "true" }).apiDocs).toBe(true);
  });

  it("requires secrets in production", () => {
    expect(() => loadConfig({ NODE_ENV: "production" })).toThrow(/must be set in production/);
  });

  it("rejects a malformed PII key", () => {
    expect(() => loadConfig({ PII_ENCRYPTION_KEY: "abc" })).toThrow(/64 hex/);
  });

  it("never falls back to a development key on a public chain", () => {
    expect(() => loadConfig({ CHAIN_ID: "421614" })).toThrow(/REGISTRAR_PRIVATE_KEY/);
  });
});
