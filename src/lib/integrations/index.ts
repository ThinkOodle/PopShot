/**
 * Integrations module exports
 */

// Types - export everything from types
export type {
  IntegrationType,
  Destination,
  SubDestination,
  Tag,
  UploadResult,
  BugReport,
  SubmissionResult,
  IntegrationCredentials,
  FizzyCredentials,
  BasecampCredentials,
  GitHubCredentials,
  GitHubDestinationInfo,
  BasecampDestinationType,
  FizzyDestinationInfo,
  BasecampDestinationInfo,
  UrlDestinationMap,
  IntegrationPreferences,
  Integration,
} from './types'

export { IntegrationError } from './types'

// Integrations
export { FizzyIntegration, fizzyIntegration } from './fizzy'
export { BasecampIntegration, basecampIntegration } from './basecamp'
export { GitHubIntegration, githubIntegration } from './github'

// Registry
export {
  integrationRegistry,
  getIntegration,
  getAllIntegrations,
  getConfiguredIntegrations,
} from './registry'
