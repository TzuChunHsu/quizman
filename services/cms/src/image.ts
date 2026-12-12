/**
 * The container image this Worker expects ([[env.main.containers]] image in wrangler.toml): the official Directus
 * image, pinned by tag, with the digest Cloudflare resolved that tag to and the hash of the image's own entrypoint.
 * The boot supervisor reports the entrypoint's hash from inside the container, so the boot report can say whether
 * the container runs the image this deploy was tested against.
 */
export const IMAGE = {
  ref: 'docker.io/directus/directus:12.7.0',
  digest: 'sha256:f197911d949a37d882f781b0381955b851c86625435014cd67bdaf3eabcff2a7',
  directusVersion: '12.7.0',
  entrypointSha256: 'af004810a1d9210076d1387b5480486b4cdef11889d8b84a95310bdc5ced0282',
} as const;
