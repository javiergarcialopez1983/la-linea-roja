/// <reference path="../../worker-configuration.d.ts" />

export interface WorkerEnv extends Env {
  CF_ACCESS_AUD?: string;
  CF_ACCESS_TEAM_DOMAIN?: string;
  ALLOWED_EMAIL?: string;
  ORS_API_KEY?: string;
  DEV_AUTH_BYPASS_EMAIL?: string;
}

export interface AuthVariables {
  userEmail: string;
}
