import type { DrmType, FormatCategory, FormatPriority } from '../../src/types/media.ts';

/**
 * Every media format CS3 is expected to meet, and what each one needs.
 *
 * Issue #64 asked for compatibility to be judged in seven separate categories,
 * because a container being readable says nothing about the codecs inside it,
 * and a file that downloads says nothing about whether it streams. This table
 * is that analysis as data, so the app can answer the question for the machine
 * in front of it instead of a document answering it for a machine in general.
 *
 * Two facts sit on each row, kept apart on purpose:
 *
 *  - **`requires`** is what a media tool must have for the format to be read
 *    at all: a decoder, demuxer, protocol or filter, by the tool's own name.
 *    Any one alternative is enough. It is checked at runtime against what the
 *    installed ffmpeg and mpv say they carry (`formatInventory.ts`), never
 *    assumed, because the bundled builds differ by platform and an installed
 *    system copy can be anything.
 *  - **`route`** is what CS3's own pipeline does with it today. `routed` means
 *    the inspection, decision and playback path handles it; `unverified` means
 *    the engines should cope but nothing has proved it through CS3;
 *    `conditional` means the result depends on hardware, display or receiver;
 *    `not-integrated` means there is no pipeline for it whatever the tools say.
 *
 * A tool *advertising* a decoder is not playback. That is why a row with a
 * decoder present still reads `unverified` or `conditional` until it has been
 * played through the shipping pipeline, and why hardware decoders are shown as
 * "listed" rather than working.
 *
 * Adding a format is adding a row. Nothing else needs to learn about it.
 */

export type RequirementKind = 'decoder' | 'demuxer' | 'protocol' | 'filter';

export interface FormatRequirement {
  kind: RequirementKind;
  name: string;
}

export type FormatRoute = 'routed' | 'unverified' | 'conditional' | 'not-integrated';

export interface FormatCatalogEntry {
  id: string;
  category: FormatCategory;
  label: string;
  /** Any one of these, present in any tool, makes the format readable. Absent: nothing to check. */
  requires?: FormatRequirement[];
  /** The ffprobe codec name the renderer's `canPlayType` record is keyed by. */
  browserCodec?: string;
  /** The codec name mpv's `--hwdec=help` lists hardware decoders under. */
  hwdecCodec?: string;
  /** EME DRM key system probed by the renderer (`widevine`, `playready`, `clearkey`). */
  emeScheme?: DrmType;
  engines: string[];
  route: FormatRoute;
  dependsOn?: string;
  priority?: FormatPriority;
  note?: string;
}

const decoder = (...names: string[]): FormatRequirement[] => names.map((name) => ({ kind: 'decoder', name }));
const demuxer = (...names: string[]): FormatRequirement[] => names.map((name) => ({ kind: 'demuxer', name }));
const protocol = (...names: string[]): FormatRequirement[] => names.map((name) => ({ kind: 'protocol', name }));
const filter = (...names: string[]): FormatRequirement[] => names.map((name) => ({ kind: 'filter', name }));

const CHROMIUM_MPV = ['Chromium', 'mpv'];
const MPV_FFMPEG = ['mpv', 'FFmpeg'];
const MPV = ['mpv'];

export const FORMAT_CATALOG: readonly FormatCatalogEntry[] = [
  // --- Containers ------------------------------------------------------------
  { id: 'mp4', category: 'container', label: 'MP4 / M4V', requires: demuxer('mov', 'mp4'), engines: CHROMIUM_MPV, route: 'routed' },
  { id: 'mkv', category: 'container', label: 'MKV (Matroska)', requires: demuxer('matroska'), engines: MPV_FFMPEG, route: 'routed' },
  { id: 'webm', category: 'container', label: 'WebM', requires: demuxer('webm', 'matroska'), engines: CHROMIUM_MPV, route: 'routed' },
  { id: 'mov', category: 'container', label: 'MOV (QuickTime)', requires: demuxer('mov'), engines: ['mpv', 'Chromium'], route: 'routed' },
  { id: 'avi', category: 'container', label: 'AVI', requires: demuxer('avi'), engines: MPV_FFMPEG, route: 'routed' },
  { id: 'flv', category: 'container', label: 'FLV / F4V', requires: demuxer('flv'), engines: MPV_FFMPEG, route: 'routed' },
  { id: 'asf', category: 'container', label: 'WMV / ASF', requires: demuxer('asf'), engines: MPV_FFMPEG, route: 'routed' },
  { id: 'mpegts', category: 'container', label: 'TS / M2TS / MTS', requires: demuxer('mpegts'), engines: MPV_FFMPEG, route: 'routed' },
  { id: 'mpegps', category: 'container', label: 'MPG / MPEG', requires: demuxer('mpeg', 'mpegps'), engines: MPV_FFMPEG, route: 'routed' },
  { id: 'ogg', category: 'container', label: 'OGV / OGM', requires: demuxer('ogg'), engines: MPV, route: 'routed', priority: 'P1', note: 'OGV played; OGM not tried.' },
  { id: '3gp', category: 'container', label: '3GP / 3G2', requires: demuxer('3gp', 'mov'), engines: MPV, route: 'routed', priority: 'P1' },
  { id: 'rm', category: 'container', label: 'RM / RMVB (RealMedia)', requires: demuxer('rm'), engines: MPV, route: 'routed', priority: 'P1', note: 'RM played; RMVB not tried.' },
  { id: 'vob', category: 'container', label: 'VOB', requires: demuxer('mpeg', 'mpegps'), engines: MPV, route: 'routed', priority: 'P1' },
  { id: 'mxf', category: 'container', label: 'MXF', requires: demuxer('mxf'), engines: MPV, route: 'routed', priority: 'P1' },
  { id: 'nut', category: 'container', label: 'NUT', requires: demuxer('nut'), engines: MPV, route: 'routed', priority: 'P1' },
  { id: 'divx', category: 'container', label: 'DivX (.divx)', requires: demuxer('avi'), engines: MPV, route: 'routed', priority: 'P1' },
  { id: 'playlists', category: 'container', label: 'Playlists (M3U / PLS / XSPF / ASX / CUE)', engines: ['Playlist parser', 'mpv'], route: 'routed', priority: 'P1' },
  { id: 'dvd', category: 'container', label: 'DVD ISO / VIDEO_TS', engines: MPV, route: 'not-integrated', priority: 'P2', note: 'Needs disc menu navigation, which CS3 does not have.' },
  { id: 'bluray', category: 'container', label: 'Blu-ray ISO / BDMV', requires: protocol('bluray'), engines: MPV, route: 'not-integrated', priority: 'P2', note: 'Needs disc navigation, which CS3 does not have.' },
  { id: 'swf', category: 'container', label: 'SWF (Flash)', engines: [], route: 'not-integrated', note: 'No Flash runtime.' },

  // --- Video codecs ----------------------------------------------------------
  { id: 'h264', category: 'video-codec', label: 'H.264 / AVC', requires: decoder('h264'), browserCodec: 'h264', hwdecCodec: 'h264', engines: CHROMIUM_MPV, route: 'routed' },
  { id: 'hevc', category: 'video-codec', label: 'H.265 / HEVC', requires: decoder('hevc'), browserCodec: 'hevc', hwdecCodec: 'hevc', engines: MPV, route: 'routed', priority: 'P0', note: 'Hardware decoding still needs a test on the GPU.' },
  { id: 'hevc10', category: 'video-codec', label: 'HEVC Main 10', requires: decoder('hevc'), browserCodec: 'hevc10', hwdecCodec: 'hevc', engines: MPV, route: 'routed' },
  { id: 'av1', category: 'video-codec', label: 'AV1', requires: decoder('libdav1d', 'av1', 'libaom-av1'), browserCodec: 'av1', hwdecCodec: 'av1', engines: CHROMIUM_MPV, route: 'routed', priority: 'P0', note: 'Hardware decoding still needs a test on the GPU.' },
  { id: 'vp8', category: 'video-codec', label: 'VP8', requires: decoder('vp8', 'libvpx'), hwdecCodec: 'vp8', engines: CHROMIUM_MPV, route: 'routed' },
  { id: 'vp9', category: 'video-codec', label: 'VP9', requires: decoder('vp9', 'libvpx-vp9'), browserCodec: 'vp9', hwdecCodec: 'vp9', engines: CHROMIUM_MPV, route: 'routed', priority: 'P0', note: 'Hardware decoding still needs a test on the GPU.' },
  { id: 'vp9p2', category: 'video-codec', label: 'VP9 Profile 2 (HDR)', requires: decoder('vp9', 'libvpx-vp9'), hwdecCodec: 'vp9', engines: MPV, route: 'routed' },
  { id: 'h264hi10', category: 'video-codec', label: 'H.264 Hi10P', requires: decoder('h264'), engines: MPV, route: 'routed', dependsOn: 'Software decoding; GPUs rarely decode 10-bit H.264' },
  { id: 'mpeg1', category: 'video-codec', label: 'MPEG-1', requires: decoder('mpeg1video'), hwdecCodec: 'mpeg1video', engines: MPV, route: 'routed' },
  { id: 'mpeg2', category: 'video-codec', label: 'MPEG-2', requires: decoder('mpeg2video'), browserCodec: 'mpeg2video', hwdecCodec: 'mpeg2video', engines: MPV, route: 'routed' },
  { id: 'mpeg4', category: 'video-codec', label: 'MPEG-4 Part 2 / DivX / Xvid', requires: decoder('mpeg4'), browserCodec: 'mpeg4', hwdecCodec: 'mpeg4', engines: MPV, route: 'routed' },
  { id: 'vc1', category: 'video-codec', label: 'VC-1', requires: decoder('vc1'), hwdecCodec: 'vc1', engines: MPV, route: 'routed' },
  { id: 'wmv', category: 'video-codec', label: 'WMV1 / WMV2 / WMV3', requires: decoder('wmv3', 'wmv2', 'wmv1'), hwdecCodec: 'wmv3', engines: MPV, route: 'routed' },
  { id: 'h263', category: 'video-codec', label: 'H.263', requires: decoder('h263'), hwdecCodec: 'h263', engines: MPV, route: 'routed' },
  { id: 'flv1', category: 'video-codec', label: 'Sorenson / FLV1', requires: decoder('flv'), engines: MPV, route: 'routed' },
  { id: 'realvideo', category: 'video-codec', label: 'RealVideo RV10–RV40', requires: decoder('rv40', 'rv30', 'rv20', 'rv10'), engines: MPV, route: 'routed', note: 'RV10 and RV20 played; RV30 and RV40 not tried.' },
  { id: 'theora', category: 'video-codec', label: 'Theora', requires: decoder('theora'), engines: MPV, route: 'routed' },
  { id: 'mjpeg', category: 'video-codec', label: 'Motion JPEG', requires: decoder('mjpeg'), hwdecCodec: 'mjpeg', engines: MPV, route: 'routed' },
  { id: 'prores', category: 'video-codec', label: 'Apple ProRes', requires: decoder('prores'), engines: MPV, route: 'routed', priority: 'P2', note: 'Professional codec' },
  { id: 'dnxhd', category: 'video-codec', label: 'DNxHD / DNxHR', requires: decoder('dnxhd'), engines: MPV, route: 'routed', priority: 'P2', note: 'Professional codec' },
  { id: 'cineform', category: 'video-codec', label: 'CineForm', requires: decoder('cfhd'), engines: MPV, route: 'routed', priority: 'P2', note: 'Professional codec' },
  { id: 'ffv1', category: 'video-codec', label: 'FFV1', requires: decoder('ffv1'), engines: MPV, route: 'routed', priority: 'P2', note: 'Lossless archival codec' },
  { id: 'huffyuv', category: 'video-codec', label: 'HuffYUV / Lagarith', requires: decoder('huffyuv', 'lagarith'), engines: MPV, route: 'routed', priority: 'P2', note: 'HuffYUV played; Lagarith not tried.' },
  { id: 'vvc', category: 'video-codec', label: 'H.266 / VVC', requires: decoder('vvc', 'libvvdec'), hwdecCodec: 'vvc', engines: MPV, route: 'unverified', priority: 'P1', note: 'Successor to HEVC; needs FFmpeg 7.1 or later, or libvvdec.' },
  { id: 'evc', category: 'video-codec', label: 'MPEG-5 EVC', requires: decoder('evc', 'libxevd'), engines: MPV, route: 'unverified', priority: 'P2' },
  { id: 'lcevc', category: 'video-codec', label: 'MPEG-5 LCEVC', engines: [], route: 'not-integrated', priority: 'P2', note: 'An enhancement layer on top of a base codec; needs a dedicated decoder integration.' },
  { id: 'avs', category: 'video-codec', label: 'AVS / AVS2 / AVS3', requires: decoder('libuavs3d', 'libdavs2', 'cavs'), engines: MPV, route: 'unverified', priority: 'P2', note: 'Used by some international broadcasters. cavs alone covers AVS1 only.' },

  // --- Audio codecs ----------------------------------------------------------
  { id: 'aac', category: 'audio-codec', label: 'AAC / AAC-LC', requires: decoder('aac', 'aac_fixed', 'libfdk_aac'), engines: CHROMIUM_MPV, route: 'routed' },
  { id: 'heaac', category: 'audio-codec', label: 'HE-AAC / HE-AAC v2', requires: decoder('aac', 'libfdk_aac'), engines: MPV, route: 'routed' },
  { id: 'mp3', category: 'audio-codec', label: 'MP3', requires: decoder('mp3float', 'mp3'), engines: CHROMIUM_MPV, route: 'routed' },
  { id: 'mp2', category: 'audio-codec', label: 'MP2', requires: decoder('mp2float', 'mp2'), engines: MPV, route: 'routed' },
  { id: 'opus', category: 'audio-codec', label: 'Opus', requires: decoder('opus', 'libopus'), engines: CHROMIUM_MPV, route: 'routed' },
  { id: 'vorbis', category: 'audio-codec', label: 'Vorbis', requires: decoder('vorbis', 'libvorbis'), engines: CHROMIUM_MPV, route: 'routed' },
  { id: 'flac', category: 'audio-codec', label: 'FLAC', requires: decoder('flac'), engines: CHROMIUM_MPV, route: 'routed' },
  { id: 'pcm', category: 'audio-codec', label: 'PCM / WAV', requires: decoder('pcm_s16le'), engines: CHROMIUM_MPV, route: 'routed' },
  { id: 'ac3', category: 'audio-codec', label: 'AC-3 / Dolby Digital', requires: decoder('ac3', 'ac3_fixed'), engines: MPV_FFMPEG, route: 'routed', note: 'Chromium cannot decode it; mpv or a conversion plays it.' },
  { id: 'eac3', category: 'audio-codec', label: 'E-AC-3 / Dolby Digital Plus', requires: decoder('eac3'), engines: MPV_FFMPEG, route: 'routed' },
  { id: 'dts', category: 'audio-codec', label: 'DTS', requires: decoder('dca'), engines: MPV_FFMPEG, route: 'routed' },
  { id: 'dtshd', category: 'audio-codec', label: 'DTS-HD HR / MA', requires: decoder('dca'), engines: MPV, route: 'conditional', dependsOn: 'Full quality needs passthrough to a receiver' },
  { id: 'truehd', category: 'audio-codec', label: 'Dolby TrueHD', requires: decoder('truehd'), engines: MPV, route: 'conditional', priority: 'P0', dependsOn: 'Lossless delivery needs passthrough' },
  { id: 'atmos-eac3', category: 'audio-codec', label: 'Dolby Atmos (E-AC-3)', requires: decoder('eac3'), engines: MPV, route: 'conditional', priority: 'P0', dependsOn: 'Bitstream passthrough to an Atmos receiver', note: 'Decoding to PCM keeps the sound and loses the objects.' },
  { id: 'atmos-truehd', category: 'audio-codec', label: 'Dolby Atmos (TrueHD)', requires: decoder('truehd'), engines: MPV, route: 'conditional', priority: 'P0', dependsOn: 'Bitstream passthrough to an Atmos receiver', note: 'Decoding to PCM keeps the sound and loses the objects.' },
  { id: 'dtsx', category: 'audio-codec', label: 'DTS:X', requires: decoder('dca'), engines: MPV, route: 'conditional', priority: 'P0', dependsOn: 'Bitstream passthrough to a DTS:X receiver' },
  { id: 'alac', category: 'audio-codec', label: 'ALAC', requires: decoder('alac'), engines: MPV, route: 'routed' },
  { id: 'wma', category: 'audio-codec', label: 'WMA / WMA Pro', requires: decoder('wmav2', 'wmapro'), engines: MPV, route: 'routed', note: 'WMA played; WMA Pro not tried.' },
  { id: 'ape', category: 'audio-codec', label: "APE / Monkey's Audio", requires: decoder('ape'), engines: MPV, route: 'conditional' },
  { id: 'wavpack', category: 'audio-codec', label: 'WavPack', requires: decoder('wavpack'), engines: MPV, route: 'routed' },
  { id: 'amr', category: 'audio-codec', label: 'AMR-NB / AMR-WB', requires: decoder('amrnb', 'amrwb', 'libopencore_amrnb'), engines: MPV, route: 'routed', note: 'AMR-NB played; AMR-WB not tried.' },
  { id: 'cook', category: 'audio-codec', label: 'RealAudio / Cook', requires: decoder('cook'), engines: MPV, route: 'conditional' },
  { id: 'dsd', category: 'audio-codec', label: 'DSD / DSF / DFF', requires: decoder('dsd_lsbf', 'dsd_msbf'), engines: MPV, route: 'conditional', dependsOn: 'Converted to PCM' },
  { id: 'ac4', category: 'audio-codec', label: 'Dolby AC-4', requires: decoder('ac4'), engines: MPV, route: 'unverified', priority: 'P1' },
  { id: 'mpegh', category: 'audio-codec', label: 'MPEG-H 3D Audio', requires: decoder('libmpeghdec', 'mpegh_3d_audio'), engines: MPV, route: 'unverified', priority: 'P1' },
  { id: 'usac', category: 'audio-codec', label: 'xHE-AAC / USAC', engines: MPV, route: 'unverified', priority: 'P1', note: 'FFmpeg 7.1 decodes it inside its AAC decoder, so the decoder list cannot tell.' },
  { id: 'iamf', category: 'audio-codec', label: 'IAMF spatial audio', requires: demuxer('iamf'), engines: MPV, route: 'unverified', priority: 'P2' },

  // --- Subtitles ---------------------------------------------------------------
  { id: 'srt', category: 'subtitle', label: 'SRT', requires: decoder('subrip', 'srt'), engines: ['Chromium (converted)', 'mpv'], route: 'routed' },
  { id: 'webvtt', category: 'subtitle', label: 'WebVTT', requires: decoder('webvtt'), engines: CHROMIUM_MPV, route: 'routed' },
  { id: 'ass', category: 'subtitle', label: 'ASS / SSA', requires: decoder('ass', 'ssa'), engines: ['mpv (libass)', 'Chromium (styling lost)'], route: 'routed', note: 'Animation, fonts and positioning survive only in mpv.' },
  { id: 'pgs', category: 'subtitle', label: 'PGS / SUP', requires: decoder('pgssub'), engines: MPV, route: 'conditional', priority: 'P0', dependsOn: 'Shown only when mpv plays the stream' },
  { id: 'vobsub', category: 'subtitle', label: 'VobSub / IDX / SUB', requires: decoder('dvdsub'), engines: MPV, route: 'conditional', priority: 'P0', dependsOn: 'Shown only when mpv plays the stream' },
  { id: 'dvbsub', category: 'subtitle', label: 'DVB subtitles', requires: decoder('dvbsub'), engines: MPV, route: 'conditional', priority: 'P0', dependsOn: 'Shown only when mpv plays the stream' },
  { id: 'microdvd', category: 'subtitle', label: 'MicroDVD', requires: decoder('microdvd'), engines: CHROMIUM_MPV, route: 'routed', note: 'Read from a file beside the film.' },
  { id: 'mpl2', category: 'subtitle', label: 'MPL2', requires: decoder('mpl2'), engines: CHROMIUM_MPV, route: 'routed', note: 'Read from a file beside the film.' },
  { id: 'sami', category: 'subtitle', label: 'SAMI / SMI', requires: decoder('sami'), engines: CHROMIUM_MPV, route: 'routed', note: 'Read from a file beside the film.' },
  { id: 'ttml', category: 'subtitle', label: 'TTML / DFXP / IMSC1', engines: ['Chromium (converted)', 'Shaka', 'hls.js', 'mpv'], route: 'routed', note: 'Standalone and sidecar files convert to WebVTT; DASH and HLS render natively.' },
  { id: 'cea608', category: 'subtitle', label: 'CEA-608 / CEA-708 captions', requires: decoder('cc_dec'), engines: ['hls.js', 'Shaka', 'mpv'], route: 'routed', priority: 'P1' },
  { id: 'teletext', category: 'subtitle', label: 'Teletext subtitles', requires: decoder('libzvbi_teletextdec'), engines: MPV, route: 'unverified' },
  { id: 'lrc', category: 'subtitle', label: 'LRC lyrics', requires: demuxer('lrc'), engines: CHROMIUM_MPV, route: 'routed', note: 'Read from a file beside the film.' },

  // --- Streaming protocols -----------------------------------------------------
  { id: 'http', category: 'protocol', label: 'HTTP / HTTPS with Range', requires: protocol('https', 'http'), engines: ['Media proxy'], route: 'routed' },
  { id: 'hls', category: 'protocol', label: 'HLS / M3U8', engines: ['hls.js', 'mpv'], route: 'routed' },
  { id: 'dash', category: 'protocol', label: 'MPEG-DASH / MPD', engines: ['Shaka', 'mpv'], route: 'routed' },
  { id: 'torrent', category: 'protocol', label: 'Torrent / Magnet', engines: ['WebTorrent'], route: 'routed' },
  { id: 'local', category: 'protocol', label: 'Local files', requires: protocol('file'), engines: ['Media proxy'], route: 'routed' },
  { id: 'hls-fmp4', category: 'protocol', label: 'HLS fMP4 / CMAF', engines: ['hls.js', 'mpv'], route: 'routed' },
  { id: 'll-hls', category: 'protocol', label: 'Low-Latency HLS', engines: ['hls.js', 'mpv'], route: 'routed', priority: 'P1' },
  { id: 'll-dash', category: 'protocol', label: 'Low-Latency DASH', engines: ['Shaka'], route: 'routed', priority: 'P1' },
  { id: 'rtsp', category: 'protocol', label: 'RTSP', requires: [...protocol('rtsp'), ...demuxer('rtsp')], engines: MPV, route: 'routed' },
  { id: 'rtmp', category: 'protocol', label: 'RTMP / RTMPS', requires: protocol('rtmps', 'rtmp'), engines: MPV, route: 'routed', note: 'Played over RTMP; RTMPS not tried.' },
  { id: 'rtp', category: 'protocol', label: 'RTP / SRTP', requires: protocol('rtp', 'srtp'), engines: MPV, route: 'unverified', priority: 'P1' },
  { id: 'udp', category: 'protocol', label: 'UDP multicast (IPTV)', requires: protocol('udp'), engines: MPV, route: 'routed', note: 'Played over plain UDP; multicast not tried.' },
  { id: 'srt-transport', category: 'protocol', label: 'SRT (Secure Reliable Transport)', requires: protocol('srt', 'libsrt'), engines: MPV, route: 'routed' },
  { id: 'rist', category: 'protocol', label: 'RIST', requires: protocol('rist', 'librist'), engines: MPV, route: 'unverified', priority: 'P2' },
  { id: 'mms', category: 'protocol', label: 'MMS / MMSH', requires: protocol('mmsh', 'mmst'), engines: MPV, route: 'unverified' },
  { id: 'icecast', category: 'protocol', label: 'Icecast / SHOUTcast', requires: protocol('icecast', 'http'), engines: CHROMIUM_MPV, route: 'routed' },
  { id: 'smooth', category: 'protocol', label: 'Microsoft Smooth Streaming', engines: [], route: 'not-integrated', note: 'No manifest support in hls.js, Shaka or FFmpeg here.' },
  { id: 'hds', category: 'protocol', label: 'HDS / F4M', engines: [], route: 'not-integrated', note: 'Legacy Adobe streaming.' },
  { id: 'webrtc', category: 'protocol', label: 'WebRTC / WHEP', engines: [], route: 'not-integrated', priority: 'P2' },
  { id: 'moq', category: 'protocol', label: 'WebTransport / MoQ', engines: [], route: 'not-integrated' },

  // --- Video technologies --------------------------------------------------------
  { id: 'res-1080', category: 'video-technology', label: 'Up to 1080p / 1440p', engines: CHROMIUM_MPV, route: 'routed' },
  { id: 'res-4k', category: 'video-technology', label: '4K UHD', engines: MPV, route: 'conditional', priority: 'P0', dependsOn: 'GPU and codec' },
  { id: 'res-8k', category: 'video-technology', label: '5K / 6K / 8K', engines: MPV, route: 'conditional', priority: 'P0', dependsOn: 'GPU' },
  { id: 'bit-8', category: 'video-technology', label: '8-bit video', engines: CHROMIUM_MPV, route: 'routed' },
  { id: 'bit-10', category: 'video-technology', label: '10-bit video', engines: MPV, route: 'routed' },
  { id: 'bit-12', category: 'video-technology', label: '12-bit video', engines: MPV, route: 'conditional', dependsOn: 'Decoder' },
  { id: 'hdr10', category: 'video-technology', label: 'HDR10', engines: MPV, route: 'conditional', priority: 'P0', dependsOn: 'Display and output settings' },
  { id: 'hdr10plus', category: 'video-technology', label: 'HDR10+', engines: MPV, route: 'conditional', priority: 'P0', dependsOn: 'Dynamic metadata handling' },
  { id: 'hlg', category: 'video-technology', label: 'HLG', engines: MPV, route: 'conditional', priority: 'P0', dependsOn: 'Display and tone mapping' },
  { id: 'dv5', category: 'video-technology', label: 'Dolby Vision profile 5', engines: MPV, route: 'conditional', priority: 'P0', dependsOn: 'Rendering that reads the RPU', note: 'Decoded by anything that ignores the RPU, it comes out green and magenta.' },
  { id: 'dv7', category: 'video-technology', label: 'Dolby Vision profile 7', engines: MPV, route: 'conditional', priority: 'P0', dependsOn: 'Enhancement layer is not decoded' },
  { id: 'dv8', category: 'video-technology', label: 'Dolby Vision profile 8', engines: MPV, route: 'conditional', priority: 'P0', dependsOn: 'Profile and output' },
  { id: 'tonemap', category: 'video-technology', label: 'HDR to SDR conversion', requires: filter('zscale'), engines: ['FFmpeg'], route: 'routed', note: 'Used when an HDR stream has to be re-encoded. Without zscale, CS3 does not tone-map at all rather than tone-map badly.' },
  { id: 'hfr', category: 'video-technology', label: '60 / 120 / 144 fps', engines: MPV, route: 'conditional', dependsOn: 'GPU and display' },
  { id: 'interlaced', category: 'video-technology', label: 'Interlaced video', requires: filter('bwdif', 'yadif'), engines: MPV, route: 'conditional', dependsOn: 'Deinterlacing quality' },
  { id: 'chroma', category: 'video-technology', label: '4:2:2 / 4:4:4 chroma', engines: MPV, route: 'conditional', dependsOn: 'Often software decoding' },
  { id: '3d', category: 'video-technology', label: '3D (side by side, top-bottom, MVC)', engines: [], route: 'not-integrated', priority: 'P2' },
  { id: 'vr', category: 'video-technology', label: '180° / 360° VR video', engines: [], route: 'not-integrated', priority: 'P2' },
  { id: 'alpha', category: 'video-technology', label: 'Alpha-channel video', engines: [], route: 'not-integrated' },

  // --- Encryption and DRM ----------------------------------------------------------
  { id: 'clear', category: 'protection', label: 'Unencrypted media', engines: ['All engines'], route: 'routed' },
  { id: 'hls-aes', category: 'protection', label: 'HLS AES-128', engines: ['hls.js'], route: 'conditional', dependsOn: 'A reachable key' },
  { id: 'hls-sample-aes', category: 'protection', label: 'HLS SAMPLE-AES', engines: ['hls.js'], route: 'unverified' },
  { id: 'clearkey', category: 'protection', label: 'ClearKey', emeScheme: 'clearkey', engines: ['Chromium EME', 'Shaka', 'FFmpeg (progressive only)'], route: 'routed' },
  { id: 'cenc', category: 'protection', label: 'CENC / CBCS (CMAF Multi-DRM)', engines: ['Shaka', 'Chromium EME'], route: 'conditional', dependsOn: 'Active EME key systems on this machine (ClearKey today; Widevine/PlayReady when CDM is present)' },
  { id: 'widevine', category: 'protection', label: 'Widevine CDM (L3 and L1)', emeScheme: 'widevine', engines: ['Shaka', 'Chromium EME'], route: 'not-integrated', priority: 'P1', note: 'Ready automatically when running under a Widevine-capable runtime (castLabs ECS); absent in stock Electron.' },
  { id: 'playready', category: 'protection', label: 'Microsoft PlayReady (SL2000 / SL3000)', emeScheme: 'playready', engines: ['Shaka', 'Chromium EME'], route: 'not-integrated', priority: 'P1', note: 'Ready automatically when Windows PlayReady EME CDM is available; absent in stock Electron.' },
  { id: 'fairplay', category: 'protection', label: 'Apple FairPlay', engines: [], route: 'not-integrated', priority: 'P3' },
  { id: 'other-drm', category: 'protection', label: 'Marlin, Adobe Access and other DRM', engines: [], route: 'not-integrated', priority: 'P3' },
  { id: 'disc-drm', category: 'protection', label: 'Blu-ray AACS / BD+, DVD CSS', engines: [], route: 'not-integrated' },
];

export const FORMAT_CATEGORY_ORDER: readonly FormatCategory[] = [
  'container',
  'video-codec',
  'audio-codec',
  'subtitle',
  'protocol',
  'video-technology',
  'protection',
];
