import pino from 'pino';
import { env } from './env.js';

/**
 * Structured JSON logs in production (readable by any log platform);
 * pretty, coloured output in development.
 *
 * Secrets and personal data are redacted before anything is written.
 */
export const logger = pino({
  level: env.logLevel,
  base: { env: env.nodeEnv },
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'res.headers["set-cookie"]',
      '*.password',
      '*.otp',
      '*.token',
      '*.refreshToken',
    ],
    censor: '[REDACTED]',
  },
  ...(env.isDev && {
    transport: {
      target: 'pino-pretty',
      options: { colorize: true, translateTime: 'HH:MM:ss', ignore: 'pid,hostname,env' },
    },
  }),
});
