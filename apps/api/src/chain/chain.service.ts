import { Inject, Injectable, Logger } from "@nestjs/common";
import {
  assetRegistryAbi,
  assetTokenAbi,
  type Deployment,
  getDeployment,
  identityRegistryAbi,
  ROLES,
} from "@rwa/contracts";
import {
  type Address,
  type Chain,
  createPublicClient,
  createWalletClient,
  defineChain,
  getAddress,
  type Hex,
  http,
  type PublicClient,
  type WalletClient,
  zeroAddress,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { arbitrumSepolia, foundry, polygonAmoy } from "viem/chains";

import { APP_CONFIG, type AppConfig } from "../config";

const KNOWN_CHAINS: Record<number, Chain> = {
  [foundry.id]: foundry,
  [arbitrumSepolia.id]: arbitrumSepolia,
  [polygonAmoy.id]: polygonAmoy,
};

/**
 * viem clients, contract addresses and the platform service wallet. The wallet registers investors
 * in the identity registry and, on assets that grant it PAYING_AGENT_ROLE, pays income out.
 * Its transactions are sent one at a time so concurrent requests never reuse a nonce.
 */
@Injectable()
export class ChainService {
  private readonly logger = new Logger(ChainService.name);
  readonly chain: Chain;
  readonly deployment: Deployment;
  readonly publicClient: PublicClient;
  private readonly registrar: WalletClient;
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.chain =
      KNOWN_CHAINS[config.chainId] ??
      defineChain({
        id: config.chainId,
        name: `Chain ${config.chainId}`,
        nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
        rpcUrls: { default: { http: [config.rpcUrl] } },
      });
    this.deployment = getDeployment(config.chainId);
    const transport = http(config.rpcUrl);
    this.publicClient = createPublicClient({ chain: this.chain, transport }) as PublicClient;
    this.registrar = createWalletClient({
      chain: this.chain,
      transport,
      account: privateKeyToAccount(config.registrarKey),
    });
    this.logger.log(`Chain ${config.chainId}, registrar ${this.registrar.account!.address}`);
  }

  get registrarAddress(): Address {
    return this.registrar.account!.address;
  }

  /** Writes or renews an investor in the IdentityRegistry and waits for the receipt. */
  async registerInvestor(wallet: Address, country: number, tier: number, expiresAt: Date): Promise<Hex> {
    const registry = this.deployment.identityRegistry;
    const expiry = BigInt(Math.floor(expiresAt.getTime() / 1000));
    const current = await this.publicClient.readContract({
      address: registry,
      abi: identityRegistryAbi,
      functionName: "investorOf",
      args: [wallet],
    });
    const functionName = current.registered ? "updateInvestor" : "registerInvestor";
    return this.send(() =>
      this.registrar.writeContract({
        address: registry,
        abi: identityRegistryAbi,
        functionName,
        args: [wallet, country, tier, expiry],
        account: this.registrar.account!,
        chain: this.chain,
      }),
    );
  }

  /**
   * Writes the investor's withholding-tax category to the identity registry. Every asset token
   * reads it when the investor claims income. The wallet must be registered first.
   */
  async setTaxCategory(wallet: Address, category: number): Promise<Hex> {
    return this.send(() =>
      this.registrar.writeContract({
        address: this.deployment.identityRegistry,
        abi: identityRegistryAbi,
        functionName: "setTaxCategory",
        args: [wallet, category],
        account: this.registrar.account!,
        chain: this.chain,
      }),
    );
  }

  async taxCategoryOf(wallet: Address): Promise<number> {
    return this.publicClient.readContract({
      address: this.deployment.identityRegistry,
      abi: identityRegistryAbi,
      functionName: "taxCategoryOf",
      args: [wallet],
    });
  }

  async revokeInvestor(wallet: Address): Promise<Hex> {
    return this.send(() =>
      this.registrar.writeContract({
        address: this.deployment.identityRegistry,
        abi: identityRegistryAbi,
        functionName: "revokeInvestor",
        args: [wallet],
        account: this.registrar.account!,
        chain: this.chain,
      }),
    );
  }

  // ---- Automatic income payouts --------------------------------------------------------------

  /** True when the asset has turned automatic payouts on by granting this wallet PAYING_AGENT_ROLE. */
  async isPayingAgent(token: Address): Promise<boolean> {
    return this.publicClient.readContract({
      address: token,
      abi: assetTokenAbi,
      functionName: "hasRole",
      args: [ROLES.PAYING_AGENT, this.registrarAddress],
    });
  }

  /** Income each wallet could claim from the asset now, gross of tax. */
  async claimable(token: Address, wallets: Address[]): Promise<bigint[]> {
    return Promise.all(
      wallets.map((wallet) =>
        this.publicClient.readContract({
          address: token,
          abi: assetTokenAbi,
          functionName: "claimableIncome",
          args: [wallet],
        }),
      ),
    );
  }

  /** Pays every listed holder's income, less tax withheld, straight to their wallet. */
  async payIncome(token: Address, wallets: Address[]): Promise<Hex> {
    return this.send(() =>
      this.registrar.writeContract({
        address: token,
        abi: assetTokenAbi,
        functionName: "payIncome",
        args: [wallets],
        account: this.registrar.account!,
        chain: this.chain,
      }),
    );
  }

  /** Latest block time; on a back-dated local chain this differs from the wall clock. */
  async chainTime(): Promise<Date> {
    const block = await this.publicClient.getBlock();
    return new Date(Number(block.timestamp) * 1000);
  }

  /**
   * The platform's "now": the later of the wall clock and the chain clock. Expiry dates written to
   * the registry must be in the future for both, and a back-dated local chain runs behind.
   */
  async now(): Promise<Date> {
    const chainNow = await this.chainTime();
    return new Date(Math.max(Date.now(), chainNow.getTime()));
  }

  /** True for platform contracts and listed asset tokens. */
  async isPlatformContract(address: Address): Promise<boolean> {
    const d = this.deployment;
    const fixed = [
      d.identityRegistry,
      d.assetRegistry,
      d.issuanceDesk,
      d.assetFactory,
      d.settlementToken,
      d.reserveOracle,
      d.secondaryMarket,
    ].filter(Boolean);
    if (fixed.some((a) => a.toLowerCase() === address.toLowerCase())) return true;
    const assetId = await this.publicClient.readContract({
      address: d.assetRegistry,
      abi: assetRegistryAbi,
      functionName: "assetIdOf",
      args: [getAddress(address)],
    });
    return assetId !== 0n;
  }

  /** Sends one service-wallet transaction after the previous one is mined, then waits for its receipt. */
  private send(write: () => Promise<Hex>): Promise<Hex> {
    const next = this.writeQueue.then(async () => {
      const hash = await write();
      await this.waitFor(hash);
      return hash;
    });
    this.writeQueue = next.catch(() => undefined);
    return next;
  }

  private async waitFor(hash: Hex) {
    const receipt = await this.publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`Transaction ${hash} reverted`);
    return receipt;
  }

  static readonly zeroAddress = zeroAddress;
}
