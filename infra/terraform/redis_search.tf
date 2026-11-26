# Regional Redis Cluster (counters, SWR cache, rate limits, Pub/Sub) + Meilisearch HA Cluster

resource "aws_security_group" "redis_sg" {
  name   = "${local.name_prefix}-redis-sg"
  vpc_id = var.vpc_id

  ingress {
    from_port   = 6379
    to_port     = 6379
    protocol    = "tcp"
    cidr_blocks = var.app_cidr_blocks
  }
}

resource "aws_elasticache_subnet_group" "kart_redis_subnets" {
  name       = "${local.name_prefix}-redis-subnets"
  subnet_ids = var.private_subnet_ids
}

resource "aws_elasticache_replication_group" "kart_redis" {
  replication_group_id       = "${local.name_prefix}-redis"
  description                = "Clustered Redis for Kart 10M-user cache, presence, rate-limit & WS Pub/Sub"
  node_type                  = "cache.r7g.xlarge"
  num_node_groups            = 3
  replicas_per_node_group    = 1
  parameter_group_name       = "default.redis7.cluster.on"
  engine_version             = "7.1"
  port                       = 6379
  automatic_failover_enabled = true
  multi_az_enabled           = true
  at_rest_encryption_enabled = true
  transit_encryption_enabled = true
  subnet_group_name          = aws_elasticache_subnet_group.kart_redis_subnets.name
  security_group_ids         = [aws_security_group.redis_sg.id]
}

resource "aws_security_group" "search_sg" {
  name   = "${local.name_prefix}-meilisearch-sg"
  vpc_id = var.vpc_id

  ingress {
    from_port   = 7700
    to_port     = 7700
    protocol    = "tcp"
    cidr_blocks = var.app_cidr_blocks
  }
}

resource "aws_ecs_task_definition" "meilisearch" {
  family                   = "${local.name_prefix}-meilisearch"
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = "4096"
  memory                   = "8192"

  container_definitions = jsonencode([
    {
      name      = "meilisearch"
      image     = "getmeili/meilisearch:v1.11"
      essential = true
      portMappings = [{
        containerPort = 7700
        protocol      = "tcp"
      }]
      environment = [
        { name = "MEILI_ENV", value = "production" },
        { name = "MEILI_NO_ANALYTICS", value = "true" },
        { name = "MEILI_MASTER_KEY", value = var.meilisearch_master_key },
        { name = "MEILI_MAX_INDEXING_MEMORY", value = "4GiB" }
      ]
    }
  ])
}

resource "aws_ecs_service" "meilisearch_ha" {
  name            = "${local.name_prefix}-meilisearch-ha"
  cluster         = aws_ecs_cluster.kart_cluster.id
  task_definition = aws_ecs_task_definition.meilisearch.arn
  desired_count   = 3
  launch_type     = "FARGATE"

  network_configuration {
    subnets         = var.private_subnet_ids
    security_groups = [aws_security_group.search_sg.id]
  }
}
