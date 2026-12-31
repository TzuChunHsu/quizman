/**
 * The sign-in providers' own marks, for their sign-in and link buttons only (docs/ASSET_RIGHTS.md, MARK-01). Path data
 * from gilbarbara/logos (CC0), unedited; Facebook uses its white mark on the blue button. Do not recolour or redraw.
 */
import type { Provider } from './account-link.logic';

export interface ProviderMark {
  viewBox: string;
  paths: readonly { fill: string; d: string }[];
}

export const PROVIDER_MARKS: Record<Provider, ProviderMark> = {
  apple: {
    viewBox: '0 0 256 315',
    paths: [
      {
        fill: '#000000',
        d: 'M213.803 167.03c.442 47.58 41.74 63.413 42.197 63.615c-.35 1.116-6.599 22.563-21.757 44.716c-13.104 19.153-26.705 38.235-48.13 38.63c-21.05.388-27.82-12.483-51.888-12.483c-24.061 0-31.582 12.088-51.51 12.871c-20.68.783-36.428-20.71-49.64-39.793c-27-39.033-47.633-110.3-19.928-158.406c13.763-23.89 38.36-39.017 65.056-39.405c20.307-.387 39.475 13.662 51.889 13.662c12.406 0 35.699-16.895 60.186-14.414c10.25.427 39.026 4.14 57.503 31.186c-1.49.923-34.335 20.044-33.978 59.822M174.24 50.199c10.98-13.29 18.369-31.79 16.353-50.199c-15.826.636-34.962 10.546-46.314 23.828c-10.173 11.763-19.082 30.589-16.678 48.633c17.64 1.365 35.66-8.964 46.64-22.262',
      },
    ],
  },
  google: {
    viewBox: '0 0 256 262',
    paths: [
      {
        fill: '#4285f4',
        d: 'M255.878 133.451c0-10.734-.871-18.567-2.756-26.69H130.55v48.448h71.947c-1.45 12.04-9.283 30.172-26.69 42.356l-.244 1.622l38.755 30.023l2.685.268c24.659-22.774 38.875-56.282 38.875-96.027',
      },
      {
        fill: '#34a853',
        d: 'M130.55 261.1c35.248 0 64.839-11.605 86.453-31.622l-41.196-31.913c-11.024 7.688-25.82 13.055-45.257 13.055c-34.523 0-63.824-22.773-74.269-54.25l-1.531.13l-40.298 31.187l-.527 1.465C35.393 231.798 79.49 261.1 130.55 261.1',
      },
      {
        fill: '#fbbc05',
        d: 'M56.281 156.37c-2.756-8.123-4.351-16.827-4.351-25.82c0-8.994 1.595-17.697 4.206-25.82l-.073-1.73L15.26 71.312l-1.335.635C5.077 89.644 0 109.517 0 130.55s5.077 40.905 13.925 58.602z',
      },
      {
        fill: '#eb4335',
        d: 'M130.55 50.479c24.514 0 41.05 10.589 50.479 19.438l36.844-35.974C195.245 12.91 165.798 0 130.55 0C79.49 0 35.393 29.301 13.925 71.947l42.211 32.783c10.59-31.477 39.891-54.251 74.414-54.251',
      },
    ],
  },
  facebook: {
    viewBox: '0 0 256 256',
    paths: [
      {
        fill: '#FFFFFF',
        d: 'M256 128C256 57.308 198.692 0 128 0S0 57.308 0 128c0 63.888 46.808 116.843 108 126.445V165H75.5v-37H108V99.8c0-32.08 19.11-49.8 48.348-49.8C170.352 50 185 52.5 185 52.5V84h-16.14C152.959 84 148 93.867 148 103.99V128h35.5l-5.675 37H148v89.445c61.192-9.602 108-62.556 108-126.445',
      },
      {
        fill: '#1877F2',
        d: 'm177.825 165l5.675-37H148v-24.01C148 93.866 152.959 84 168.86 84H185V52.5S170.352 50 156.347 50C127.11 50 108 67.72 108 99.8V128H75.5v37H108v89.445A129 129 0 0 0 128 256a129 129 0 0 0 20-1.555V165z',
      },
    ],
  },
};

/** The email button's envelope, in lines the colour of its label; drawn for this app from the Owner's sketch (MARK-02). */
export const EMAIL_MARK = {
  viewBox: '0 0 48 30',
  lines:
    'M4 2H44A2 2 0 0 1 46 4V26A2 2 0 0 1 44 28H4A2 2 0 0 1 2 26V4A2 2 0 0 1 4 2ZM3 3L24 19L45 3M3 27L17 13.7M45 27L31 13.7',
};

/** Button colours per provider: white for Apple (our stage is dark) and Google, Facebook's own blue. */
export const PROVIDER_COLORS: Record<Provider, { face: string; pressed: string; edge: string; text: string }> = {
  apple: { face: '#FFFFFF', pressed: '#E6E6E6', edge: '#FFFFFF', text: '#000000' },
  google: { face: '#FFFFFF', pressed: '#E8EAED', edge: '#747775', text: '#1F1F1F' },
  facebook: { face: '#1877F2', pressed: '#1467D3', edge: '#1877F2', text: '#FFFFFF' },
};
