/**
 * Broadcast addresses that are not web requests: cameras (rtsp), encoders
 * (rtmp, srt), a network's own television (udp, rtp) and old radio (mms).
 *
 * Only mpv opens them. The list is closed: an address from a playlist must not
 * reach mpv's other protocols, which include reading files and running filters.
 */
export const isNetworkStream = (url: string): boolean =>
  /^(rtsps?|rtmp(s|t|e|te|ts)?|srt|udp|rtp|srtp|tcp|mms(h|t)?):\/\/[^\s]+$/i.test(url);

/** An address a viewer or a playlist may give to be played. */
export const isStreamAddress = (url: string): boolean =>
  /^https?:\/\/[^\s]+$/i.test(url) || isNetworkStream(url);
