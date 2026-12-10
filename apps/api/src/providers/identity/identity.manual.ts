import { ProviderError } from '../http';
import type {
  CompanyVerificationResult,
  IdentityProvider,
  PersonVerificationResult,
  RelationResult,
} from './identity.port';

/**
 * «До ТОО» mode (docs/09 §0, §1): no identity provider. A person is verified by an administrator from the анкета and a
 * photo of the document; a company by its registration document. The automatic checks are never called in this mode —
 * a call means a code path forgot the mode, so it fails loudly instead of approving anyone.
 */
export class ManualIdentityProvider implements IdentityProvider {
  readonly name = 'manual';

  verifyPerson(): Promise<PersonVerificationResult> {
    return Promise.reject(
      new ProviderError('PROVIDER_UNAVAILABLE', 'manual', 'persons are verified by an administrator'),
    );
  }

  verifyCompany(): Promise<CompanyVerificationResult> {
    return Promise.reject(
      new ProviderError('PROVIDER_UNAVAILABLE', 'manual', 'companies are verified by an administrator'),
    );
  }

  /** Related persons (D07) are not searched without the registry: nothing found, and the answer says it is partial. */
  findRelations(): Promise<RelationResult> {
    return Promise.resolve({ companies: [], partial: true });
  }
}
