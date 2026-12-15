export interface BoxRelay {
  socketPath: string;
  connect(port: number): Promise<void>;
  close(): Promise<void>;
  bridge?(port: number): Promise<void>;
  port?: number;
}
