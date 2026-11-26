# 10M-user Postgres Primary + Dedicated Read Replicas + Supavisor Pooler Tuning

resource "aws_security_group" "postgres_sg" {
  name        = "${local.name_prefix}-postgres-sg"
  description = "Restrict Postgres & Supavisor access to app workloads"
  vpc_id      = var.vpc_id

  ingress {
    from_port   = 5432
    to_port     = 5432
    protocol    = "tcp"
    cidr_blocks = var.app_cidr_blocks
  }

  ingress {
    from_port   = 6543
    to_port     = 6543
    protocol    = "tcp"
    cidr_blocks = var.app_cidr_blocks
  }
}

resource "aws_db_subnet_group" "kart_db_subnets" {
  name       = "${local.name_prefix}-db-subnets"
  subnet_ids = var.private_subnet_ids
}

resource "aws_db_parameter_group" "kart_pg16_10m" {
  name   = "${local.name_prefix}-pg16-10m"
  family = "postgres16"

  parameter {
    name  = "shared_preload_libraries"
    value = "pg_stat_statements,pg_cron"
  }
  parameter {
    name  = "pg_stat_statements.track"
    value = "all"
  }
  parameter {
    name  = "pg_stat_statements.max"
    value = "10000"
  }
  parameter {
    name  = "log_min_duration_statement"
    value = "50" # Log queries exceeding 50ms budget
  }
  parameter {
    name  = "statement_timeout"
    value = "8000" # Guard against runaway queries
  }
  parameter {
    name  = "idle_in_transaction_session_timeout"
    value = "10000"
  }
  parameter {
    name  = "max_connections"
    value = "2000"
  }
  parameter {
    name  = "random_page_cost"
    value = "1.1" # NVMe gp3 SSD optimization
  }
}

resource "aws_db_instance" "kart_primary" {
  identifier                  = "${local.name_prefix}-pg-primary"
  engine                      = "postgres"
  engine_version              = "16.4"
  instance_class              = "db.r6g.4xlarge" # 16 vCPU, 128 GB RAM
  allocated_storage           = 1000
  max_allocated_storage       = 8000
  storage_type                = "gp3"
  iops                        = 16000
  storage_throughput          = 1000
  storage_encrypted           = true
  multi_az                    = true
  db_name                     = "postgres"
  username                    = "postgres"
  password                    = var.postgres_master_password
  db_subnet_group_name        = aws_db_subnet_group.kart_db_subnets.name
  vpc_security_group_ids      = [aws_security_group.postgres_sg.id]
  parameter_group_name        = aws_db_parameter_group.kart_pg16_10m.name
  backup_retention_period     = 14
  deletion_protection         = true
  performance_insights_enabled = true
  skip_final_snapshot         = false
  final_snapshot_identifier   = "${local.name_prefix}-pg-primary-final"
}

resource "aws_db_instance" "kart_read_replica" {
  count                  = 2
  identifier             = "${local.name_prefix}-pg-replica-${count.index + 1}"
  replicate_source_db    = aws_db_instance.kart_primary.identifier
  instance_class         = "db.r6g.2xlarge" # 8 vCPU, 64 GB RAM per read replica
  storage_type           = "gp3"
  iops                   = 12000
  storage_encrypted      = true
  vpc_security_group_ids = [aws_security_group.postgres_sg.id]
  parameter_group_name   = aws_db_parameter_group.kart_pg16_10m.name
  performance_insights_enabled = true
  skip_final_snapshot    = true
}

# Supavisor transaction pooler configuration reference for application env:
# DATABASE_URL=postgres://...@supavisor.internal:6543/postgres?pgbouncer=true&prepare=false
# DATABASE_READ_REPLICA_URL=postgres://...@supavisor-ro.internal:6543/postgres?pgbouncer=true&prepare=false
