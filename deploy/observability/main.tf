terraform {
  required_version = ">= 1.7.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "= 6.73.0"
    }
  }
}

variable "account_id" {
  type     = string
  nullable = false

  validation {
    condition     = can(regex("^[0-9]{12}$", var.account_id))
    error_message = "account_id must contain exactly 12 digits."
  }
}

variable "region" {
  description = "AWS region of the hosted worker and home region of the trail."
  type        = string
  nullable    = false
}

variable "worker_instance_id" {
  description = "Instance ID of the existing hosted Roolinx worker."
  type        = string
  nullable    = false

  validation {
    condition     = can(regex("^i-([a-f0-9]{8}|[a-f0-9]{17})$", var.worker_instance_id))
    error_message = "worker_instance_id must be an EC2 instance ID."
  }
}

variable "alarm_topic_arn" {
  description = "Optional existing SNS topic in the same account and region. Empty means alarm state only."
  type        = string
  default     = ""
  nullable    = false
}

provider "aws" {
  region              = var.region
  allowed_account_ids = [var.account_id]
}

data "aws_instance" "worker" {
  instance_id = var.worker_instance_id
}

locals {
  name        = "roolinx-prelaunch"
  trail_name  = "${local.name}-audit"
  trail_arn   = "arn:aws:cloudtrail:${var.region}:${var.account_id}:trail/${local.trail_name}"
  site_prefix = "arn:aws:s3:::cookist-${var.account_id}-"
}

resource "aws_s3_bucket" "audit" {
  bucket_prefix = "roolinx-audit-${var.account_id}-"
  force_destroy = false

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_public_access_block" "audit" {
  bucket                  = aws_s3_bucket.audit.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "audit" {
  bucket = aws_s3_bucket.audit.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "audit" {
  bucket = aws_s3_bucket.audit.id

  rule {
    id     = "expire-audit-logs"
    status = "Enabled"

    filter {
      prefix = "AWSLogs/${var.account_id}/"
    }

    expiration {
      days = 365
    }
  }
}

resource "aws_s3_bucket_policy" "audit" {
  bucket = aws_s3_bucket.audit.id
  depends_on = [
    aws_s3_bucket_public_access_block.audit,
  ]
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "RequireTLS"
        Effect    = "Deny"
        Principal = "*"
        Action    = "s3:*"
        Resource  = [aws_s3_bucket.audit.arn, "${aws_s3_bucket.audit.arn}/*"]
        Condition = { Bool = { "aws:SecureTransport" = "false" } }
      },
      {
        Sid       = "CloudTrailCheckBucket"
        Effect    = "Allow"
        Principal = { Service = "cloudtrail.amazonaws.com" }
        Action    = "s3:GetBucketAcl"
        Resource  = aws_s3_bucket.audit.arn
        Condition = { StringEquals = { "aws:SourceArn" = local.trail_arn } }
      },
      {
        Sid       = "CloudTrailWriteLogs"
        Effect    = "Allow"
        Principal = { Service = "cloudtrail.amazonaws.com" }
        Action    = "s3:PutObject"
        Resource  = "${aws_s3_bucket.audit.arn}/AWSLogs/${var.account_id}/*"
        Condition = {
          StringEquals = {
            "aws:SourceArn" = local.trail_arn
            "s3:x-amz-acl"  = "bucket-owner-full-control"
          }
        }
      }
    ]
  })
}

resource "aws_cloudtrail" "audit" {
  name                          = local.trail_name
  s3_bucket_name                = aws_s3_bucket.audit.id
  enable_logging                = true
  is_multi_region_trail         = true
  include_global_service_events = true
  enable_log_file_validation    = true

  advanced_event_selector {
    name = "Account management events"
    field_selector {
      field  = "eventCategory"
      equals = ["Management"]
    }
  }

  advanced_event_selector {
    name = "Managed site S3 object writes"
    field_selector {
      field  = "eventCategory"
      equals = ["Data"]
    }
    field_selector {
      field  = "resources.type"
      equals = ["AWS::S3::Object"]
    }
    field_selector {
      field       = "resources.ARN"
      starts_with = [local.site_prefix]
    }
    field_selector {
      field  = "readOnly"
      equals = ["false"]
    }
  }

  depends_on = [
    aws_s3_bucket_policy.audit,
    aws_s3_bucket_server_side_encryption_configuration.audit,
    aws_s3_bucket_lifecycle_configuration.audit,
  ]
}

resource "aws_cloudwatch_metric_alarm" "worker" {
  for_each = {
    status = {
      metric      = "StatusCheckFailed"
      statistic   = "Maximum"
      threshold   = 1
      periods     = 2
      missing     = "breaching"
      description = "EC2 status checks fail or stop reporting for two five-minute periods."
    }
    cpu = {
      metric      = "CPUUtilization"
      statistic   = "Average"
      threshold   = 85
      periods     = 3
      missing     = "missing"
      description = "EC2 average CPU reaches 85 percent in three consecutive five-minute periods."
    }
  }

  alarm_name          = "${local.name}-worker-${each.key}"
  alarm_description   = each.value.description
  namespace           = "AWS/EC2"
  metric_name         = each.value.metric
  dimensions          = { InstanceId = data.aws_instance.worker.id }
  statistic           = each.value.statistic
  period              = 300
  evaluation_periods  = each.value.periods
  datapoints_to_alarm = each.value.periods
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = each.value.threshold
  treat_missing_data  = each.value.missing
  alarm_actions       = var.alarm_topic_arn == "" ? [] : [var.alarm_topic_arn]
  ok_actions          = var.alarm_topic_arn == "" ? [] : [var.alarm_topic_arn]

  lifecycle {
    precondition {
      condition     = var.alarm_topic_arn == "" || startswith(var.alarm_topic_arn, "arn:aws:sns:${var.region}:${var.account_id}:")
      error_message = "alarm_topic_arn must identify an SNS topic in the configured account and region."
    }
  }
}

output "trail_arn" {
  value = aws_cloudtrail.audit.arn
}

output "audit_bucket" {
  value = aws_s3_bucket.audit.id
}

output "worker_alarm_names" {
  value = { for key, alarm in aws_cloudwatch_metric_alarm.worker : key => alarm.alarm_name }
}
