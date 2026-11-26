output "postgres_primary_endpoint" {
  value = aws_db_instance.kart_primary.endpoint
}

output "postgres_read_replica_endpoints" {
  value = [for r in aws_db_instance.kart_read_replica : r.endpoint]
}

output "supavisor_transaction_pooler_port" {
  value = 6543
}

output "redis_configuration_endpoint" {
  value = aws_elasticache_replication_group.kart_redis.configuration_endpoint_address
}

output "r2_public_media_bucket" {
  value = cloudflare_r2_bucket.kart_public_media.name
}

output "r2_private_media_bucket" {
  value = cloudflare_r2_bucket.kart_private_media.name
}

output "ws_alb_dns_name" {
  value = aws_lb.ws_alb.dns_name
}
