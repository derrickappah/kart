-- Add Moolre Ghana Card KYC verification metadata to verification_requests

alter table verification_requests
  add column if not exists kyc_provider text not null default 'manual' check (kyc_provider in ('manual', 'moolre')),
  add column if not exists kyc_reference text,
  add column if not exists kyc_verification_id bigint,
  add column if not exists kyc_code text,
  add column if not exists nia_code text,
  add column if not exists kyc_charged boolean not null default false,
  add column if not exists kyc_person jsonb,
  add column if not exists kyc_request_id text;

create unique index if not exists verification_requests_kyc_reference_uidx
  on verification_requests (kyc_reference)
  where kyc_reference is not null;

create index if not exists verification_requests_kyc_provider_idx
  on verification_requests (kyc_provider);

comment on column verification_requests.kyc_provider is 'Verification method: manual admin review or automated moolre NIA KYC';
comment on column verification_requests.kyc_reference is 'Unique Moolre KYC reference sent for this check (never reused)';
comment on column verification_requests.kyc_verification_id is 'Moolre verification_id returned by /open/kyc/verify';
comment on column verification_requests.kyc_code is 'Moolre response code (e.g. AKYC00, AKYC07, AKYC11)';
comment on column verification_requests.nia_code is 'NIA verification code (00=verified, 01=no match, 03=watch list, 02/04=error)';
comment on column verification_requests.kyc_charged is 'Whether a Moolre KYC credit was charged for this check';
comment on column verification_requests.kyc_person is 'Verified NIA cardholder details returned on AKYC00';
comment on column verification_requests.kyc_request_id is 'Moolre meta.requestid for support tracing';
