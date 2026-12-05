import os


def helper(path):
    return os.path.basename(path)


class Runner:
    limit = 3

    def __init__(self, name):
        self.name = name

    def run(self):
        return helper(self.name)


LIMIT = 3
