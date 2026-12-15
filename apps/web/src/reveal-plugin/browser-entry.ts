import { installAgoraRevealRuntime } from './agora-reveal-plugin';

if (typeof window !== 'undefined') {
  installAgoraRevealRuntime(window as unknown as Parameters<typeof installAgoraRevealRuntime>[0]);
}
