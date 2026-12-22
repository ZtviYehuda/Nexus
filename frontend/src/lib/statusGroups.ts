const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

/**
 * Id of a dashboard status group, computed from its name. Same as _status_group_id in the backend
 * (zlib.crc32 of the UTF-8 name), so a status chosen by name can be sent as the `status_id` filter.
 */
export const statusGroupId = (statusName: string): number => {
  let crc = 0xffffffff;
  for (const byte of new TextEncoder().encode(statusName)) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
};
