type DemoDriver = {
  wait: (ms: number) => Promise<void>;
  scrollTo: (selector: string, ms: number, offset?: number) => Promise<void>;
  type: () => Promise<void>;
  card: () => Promise<void>;
  problem: () => Promise<void>;
  tap: (id: string) => Promise<void>;
  run: () => Promise<void>;
};

interface Window {
  __d?: DemoDriver;
}
