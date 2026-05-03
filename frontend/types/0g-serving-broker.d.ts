// Type augmentation for @0glabs/0g-serving-broker
// Package has mismatched exports field — use namespace declaration
// to allow named imports that match the actual .d.ts in types/

declare module "@0glabs/0g-serving-broker" {
  export class ZGComputeNetworkBroker {
    ledger: LedgerBroker;
    inference: InferenceBroker;
    fineTuning?: FineTuningBroker;
  }

  export interface LedgerBroker {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    getAccount(addr: string): Promise<any>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    listService(): Promise<any[]>;
  }

  export interface InferenceBroker {
    getServiceMetadata(provider: string): Promise<{ endpoint: string; model: string }>;
    getRequestHeaders(provider: string, content: string): Promise<Record<string, string>>;
    processResponse(provider: string, content: string, chatId?: string): Promise<boolean | null>;
    listService(): Promise<Array<{ provider: string; verifiable: boolean }>>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    verifyService(provider: string): Promise<boolean | null>;
  }

  export interface FineTuningBroker {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    createJob(config: any): Promise<any>;
  }

  export function createZGComputeNetworkBroker(
    signer: { sendTransaction(tx: unknown): Promise<{ hash: string }> },
    ledgerCA?: string,
    inferenceCA?: string,
    fineTuningCA?: string,
    gasPrice?: number,
    maxGasPrice?: number,
    step?: number
  ): Promise<ZGComputeNetworkBroker>;
}