create table if not exists public.mv_agent_releases (
  id uuid primary key default gen_random_uuid(),
  version text not null,
  channel text not null default 'stable',
  platform text not null default 'windows-x64',
  download_url text not null,
  sha256 text not null,
  size_bytes bigint,
  notes text,
  mandatory boolean not null default false,
  active boolean not null default true,
  published_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique(channel, platform, version),
  constraint mv_agent_releases_sha256_check check (sha256 ~ '^[0-9a-f]{64}$'),
  constraint mv_agent_releases_channel_check check (channel in ('stable','beta')),
  constraint mv_agent_releases_platform_check check (platform in ('windows-x64'))
);

create index if not exists mv_agent_releases_latest_idx
  on public.mv_agent_releases(channel, platform, active, published_at desc);

alter table public.mv_agent_releases enable row level security;
