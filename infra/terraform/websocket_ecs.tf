# Stateless WebSocket ECS/Fargate Autoscaling Service behind ALB (150k-300k Concurrent Users)

resource "aws_ecs_cluster" "kart_cluster" {
  name = "${local.name_prefix}-cluster"

  setting {
    name  = "containerInsights"
    value = "enabled"
  }
}

resource "aws_security_group" "ws_alb_sg" {
  name   = "${local.name_prefix}-ws-alb-sg"
  vpc_id = var.vpc_id

  ingress {
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_security_group" "ws_task_sg" {
  name   = "${local.name_prefix}-ws-task-sg"
  vpc_id = var.vpc_id

  ingress {
    from_port       = 8080
    to_port         = 8080
    protocol        = "tcp"
    security_groups = [aws_security_group.ws_alb_sg.id]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_lb" "ws_alb" {
  name               = "${local.name_prefix}-ws-alb"
  load_balancer_type = "application"
  subnets            = var.public_subnet_ids
  security_groups    = [aws_security_group.ws_alb_sg.id]
  idle_timeout       = 3600 # Keep persistent WebSocket connections alive
}

resource "aws_lb_target_group" "ws_tg" {
  name        = "${local.name_prefix}-ws-tg"
  port        = 8080
  protocol    = "HTTP"
  target_type = "ip"
  vpc_id      = var.vpc_id

  health_check {
    path                = "/healthz"
    interval            = 15
    timeout             = 3
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }
}

resource "aws_lb_listener" "ws_https" {
  load_balancer_arn = aws_lb.ws_alb.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = var.acm_certificate_arn

  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.ws_tg.arn
  }
}

resource "aws_ecs_task_definition" "chat_ws" {
  family                   = "${local.name_prefix}-chat-ws"
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = "2048"
  memory                   = "4096"

  container_definitions = jsonencode([
    {
      name      = "chat-ws"
      image     = var.ws_image_uri
      essential = true
      portMappings = [{
        containerPort = 8080
        protocol      = "tcp"
      }]
      environment = [
        { name = "PORT", value = "8080" },
        { name = "MAX_CONNECTIONS", value = "50000" },
        { name = "NEXT_PUBLIC_SUPABASE_URL", value = var.supabase_url },
        { name = "REDIS_URL", value = "rediss://${aws_elasticache_replication_group.kart_redis.configuration_endpoint_address}:6379" }
      ]
    }
  ])
}

resource "aws_ecs_service" "chat_ws" {
  name            = "${local.name_prefix}-chat-ws"
  cluster         = aws_ecs_cluster.kart_cluster.id
  task_definition = aws_ecs_task_definition.chat_ws.arn
  desired_count   = 6
  launch_type     = "FARGATE"

  network_configuration {
    subnets         = var.private_subnet_ids
    security_groups = [aws_security_group.ws_task_sg.id]
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.ws_tg.arn
    container_name   = "chat-ws"
    container_port   = 8080
  }
}

resource "aws_appautoscaling_target" "ws_scale_target" {
  max_capacity       = 24
  min_capacity       = 6
  resource_id        = "service/${aws_ecs_cluster.kart_cluster.name}/${aws_ecs_service.chat_ws.name}"
  scalable_dimension = "ecs:service:DesiredCount"
  service_namespace  = "ecs"
}

resource "aws_appautoscaling_policy" "ws_cpu_scaling" {
  name               = "${local.name_prefix}-ws-cpu"
  policy_type        = "TargetTrackingScaling"
  resource_id        = aws_appautoscaling_target.ws_scale_target.resource_id
  scalable_dimension = aws_appautoscaling_target.ws_scale_target.scalable_dimension
  service_namespace  = aws_appautoscaling_target.ws_scale_target.service_namespace

  target_tracking_scaling_policy_configuration {
    predefined_metric_specification {
      predefined_metric_type = "ECSServiceAverageCPUUtilization"
    }
    target_value = 60.0
  }
}
