// The lost-soul naming flow and the name prompt.

import { cleanName } from "../domain/text-cleaning";
import {
  INVALID_DISPLAY_NAME,
  isLostSoul,
  isValidDisplayName,
  nameRefusalMessage,
  rememberName,
  rememberedName,
} from "./naming";
import type { Storage } from "./ports";
import { SESSION_REFUSAL } from "./sync.svelte";

export interface NamePrompt {
  open: boolean;
  name: string;
  refusal: string;
}

// What the flow needs from outside: asking the server to take a name (a refusal code, or null once taken), the
// browser's storage, and reporting a session that has ended.
export interface NamingPorts {
  rename(name: string): Promise<string | null>;
  storage: Storage;
  refused(code: string): void;
}

export class Naming {
  prompt = $state.raw<NamePrompt>({ open: false, name: "", refusal: "" });

  private readonly ports: NamingPorts;
  private handledLostSoul = "";
  private requesting = false;

  constructor(ports: NamingPorts) {
    this.ports = ports;
  }

  // A member entering under a lost-soul name takes the remembered name ([UI-14b]), or is asked for one ([UI-14]); each
  // lost-soul name is handled once, so a dismissed prompt does not come back when the stream reconnects.
  nameIfLostSoul(ownName: string): void {
    if (!isLostSoul(ownName) || ownName === this.handledLostSoul) {
      return;
    }

    this.handledLostSoul = ownName;

    const remembered = rememberedName(this.ports.storage);
    if (remembered === "") {
      this.open();
    } else {
      void this.take(remembered, false);
    }
  }

  // A name answered in the prompt is refused inside it ([UI-14d]); a refused remembered name opens the prompt.
  async take(typed: string, prompted: boolean): Promise<void> {
    if (this.requesting) {
      return;
    }

    const name = cleanName(typed).trim();

    const refusal = isValidDisplayName(name) ? await this.request(name) : INVALID_DISPLAY_NAME;

    if (refusal === null) {
      rememberName(this.ports.storage, name);
      this.close();
    } else if (refusal === SESSION_REFUSAL) {
      this.close();
      this.ports.refused(refusal);
    } else {
      if (!prompted) {
        this.open();
      }
      this.prompt = { ...this.prompt, refusal: nameRefusalMessage(refusal) };
    }
  }

  renameSelf(ownName: string): void {
    this.open(ownName);
  }

  close(): void {
    this.prompt = { ...this.prompt, open: false };
  }

  private open(name = ""): void {
    this.prompt = { open: true, name, refusal: "" };
  }

  private async request(name: string): Promise<string | null> {
    this.requesting = true;
    try {
      return await this.ports.rename(name);
    } finally {
      this.requesting = false;
    }
  }
}
