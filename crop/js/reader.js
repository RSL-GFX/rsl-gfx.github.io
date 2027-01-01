// How to read the pictures of a video: with the browser's own reader, not the one in the graphics card, so every computer sees exactly the same pictures.
// Chrome and Edge bring one for H.264. For a few other formats there is only the one of the computer.
export async function reader(track) {
  const how = { hardwareAcceleration: 'prefer-software' };
  try { if ((await VideoDecoder.isConfigSupported({ ...await track.getDecoderConfig(), ...how })).supported) return how; } catch (e) {}
  return {};
}
