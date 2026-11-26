variable "environment" {
  type        = string
  default     = "production"
  description = "Deployment environment name"
}

variable "aws_region" {
  type        = string
  default     = "eu-west-1"
  description = "Primary AWS region closest to Ghana/West Africa Edge PoPs"
}

variable "vpc_id" {
  type        = string
  description = "Target VPC ID for Postgres, Redis, Search, and WebSocket cluster"
}

variable "private_subnet_ids" {
  type        = list(string)
  description = "Private subnets across >=2 AZs for databases and ECS tasks"
}

variable "public_subnet_ids" {
  type        = list(string)
  description = "Public subnets across >=2 AZs for WebSocket ALB"
}

variable "app_cidr_blocks" {
  type        = list(string)
  default     = ["10.0.0.0/8"]
  description = "Trusted CIDR blocks allowed to access internal data stores"
}

variable "acm_certificate_arn" {
  type        = string
  description = "ACM TLS certificate ARN for ws.kart.cx"
}

variable "cloudflare_api_token" {
  type      = string
  sensitive = true
}

variable "cloudflare_account_id" {
  type = string
}

variable "cloudflare_zone_id" {
  type = string
}

variable "postgres_master_password" {
  type      = string
  sensitive = true
}

variable "meilisearch_master_key" {
  type      = string
  sensitive = true
}

variable "supabase_url" {
  type = string
}

variable "ws_image_uri" {
  type        = string
  description = "Container image URI for services/chat-ws"
}
