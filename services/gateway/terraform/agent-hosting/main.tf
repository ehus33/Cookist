terraform {
  required_version = ">= 1.5.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

variable "runtime_role_name" {
  type        = string
  description = "Name of the role assumed by first-party site agent functions."
  default     = "cookist-agent-runtime"
}

variable "bedrock_model_arns" {
  type        = set(string)
  description = "Exact Bedrock model or inference profile ARNs the agents may invoke."
  validation {
    condition     = length(var.bedrock_model_arns) > 0 && alltrue([for arn in var.bedrock_model_arns : can(regex("^arn:aws:bedrock:[a-z0-9-]+:[0-9]*:(foundation-model|inference-profile)/[^*?]+$", arn))])
    error_message = "Provide one or more exact Bedrock model or inference profile ARNs without wildcards."
  }
}

data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}

data "aws_iam_policy_document" "runtime_trust" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "runtime" {
  name               = var.runtime_role_name
  assume_role_policy = data.aws_iam_policy_document.runtime_trust.json
}

data "aws_iam_policy_document" "runtime" {
  statement {
    actions   = ["bedrock:InvokeModel"]
    resources = sort(tolist(var.bedrock_model_arns))
  }
  statement {
    actions   = ["logs:CreateLogGroup"]
    resources = ["arn:${data.aws_partition.current.partition}:logs:*:${data.aws_caller_identity.current.account_id}:log-group:/aws/lambda/cookist-agent-*"]
  }
  statement {
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["arn:${data.aws_partition.current.partition}:logs:*:${data.aws_caller_identity.current.account_id}:log-group:/aws/lambda/cookist-agent-*:log-stream:*"]
  }
}

resource "aws_iam_role_policy" "runtime" {
  name   = "cookist-agent-runtime"
  role   = aws_iam_role.runtime.id
  policy = data.aws_iam_policy_document.runtime.json
}

data "aws_iam_policy_document" "worker" {
  statement {
    actions = [
      "lambda:CreateFunction", "lambda:DeleteFunction", "lambda:GetFunction",
      "lambda:InvokeFunction", "lambda:ListTags", "lambda:ListVersionsByFunction", "lambda:TagResource"
    ]
    resources = ["arn:${data.aws_partition.current.partition}:lambda:*:${data.aws_caller_identity.current.account_id}:function:cookist-agent-*"]
  }
  statement {
    actions   = ["iam:PassRole"]
    resources = [aws_iam_role.runtime.arn]
    condition {
      test     = "StringEquals"
      variable = "iam:PassedToService"
      values   = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_policy" "worker" {
  name   = "cookist-agent-hosting-worker"
  policy = data.aws_iam_policy_document.worker.json
}

output "runtime_role_arn" {
  value = aws_iam_role.runtime.arn
}

output "worker_policy_arn" {
  value = aws_iam_policy.worker.arn
}
