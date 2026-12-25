"""Stokzo's advice service: what tomorrow may bring, and what is worth knowing today.

It only reads. It signs in to PostgreSQL with its own role, which cannot change anything and cannot see
passwords, emails, pay or customers' details. The Node.js server is the only thing that may ask it a question.
"""
