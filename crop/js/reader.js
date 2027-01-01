// Macs and all other computers work differently here. On a Mac the graphics card reads, draws and writes the videos: fast, and never a problem.
// Everywhere else (Windows laptops with Intel graphics left black blocks in finished videos) the processor does it, the same way on every computer.
export const MAC = (() => { const n = navigator, d = n.userAgentData; return d && d.platform ? d.platform === 'macOS' : /^Mac/.test(n.platform || ''); })();
export const OWN = MAC ? {} : { willReadFrequently: true }; // such a canvas lives in the computer's own memory
// How to read the pictures of a video. Chrome and Edge bring a reader of their own for H.264. For a few other formats there is only the one of the computer.
export async function reader(track) {
  const how = { hardwareAcceleration: 'prefer-software' }; if (MAC) return {};
  try { if ((await VideoDecoder.isConfigSupported({ ...await track.getDecoderConfig(), ...how })).supported) return how; } catch (e) {}
  return {};
}
