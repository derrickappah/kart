# Cloudflare R2 Zero-Egress Storage + cdn.kart.cx Custom Domain + Image Resizing Rules

resource "cloudflare_r2_bucket" "kart_public_media" {
  account_id = var.cloudflare_account_id
  name       = "kart-public-media-${var.environment}"
  location   = "WEUR"
}

resource "cloudflare_r2_bucket" "kart_private_media" {
  account_id = var.cloudflare_account_id
  name       = "kart-private-media-${var.environment}"
  location   = "WEUR"
}

resource "cloudflare_r2_custom_domain" "cdn_domain" {
  account_id  = var.cloudflare_account_id
  bucket_name = cloudflare_r2_bucket.kart_public_media.name
  domain      = "cdn.kart.cx"
  enabled     = true
  zone_id     = var.cloudflare_zone_id
  min_tls     = "1.2"
}

# Edge cache & CORS response headers on cdn.kart.cx
resource "cloudflare_ruleset" "cdn_cache_and_images" {
  zone_id     = var.cloudflare_zone_id
  name        = "Kart CDN Cache Rules"
  description = "Aggressive 1-year edge caching for immutable R2 media & WebP transforms"
  kind        = "zone"
  phase       = "http_request_cache_settings"

  rules {
    action = "set_cache_settings"
    action_parameters {
      cache = true
      edge_ttl {
        mode    = "override_origin"
        default = 31536000
      }
      browser_ttl {
        mode    = "override_origin"
        default = 86400
      }
    }
    expression  = "(http.host eq \"cdn.kart.cx\")"
    description = "Cache R2 media on Cloudflare edge"
    enabled     = true
  }
}
