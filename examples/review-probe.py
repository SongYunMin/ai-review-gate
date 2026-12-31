import os


def report_directory() -> str:
    return os.environ["REVIEW_PROBE_OUTPUT_DIR"]
