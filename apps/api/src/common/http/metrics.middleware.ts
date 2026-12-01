import type { NextFunction, Request, Response } from 'express';
import { Metrics } from './metrics';

export function metricsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const end = Metrics.httpDuration.startTimer();
  res.on('finish', () => {
    const route = (req.route?.path as string | undefined) ?? 'unmatched';
    Metrics.httpRequests.inc({ method: req.method, route, status: String(res.statusCode) });
    end({ method: req.method, route });
  });
  next();
}
