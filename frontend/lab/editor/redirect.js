// The editor's old address: the same place under /photos/, query string and hash kept (?open=<id>).
location.replace(`/photos/${location.search}${location.hash}`);
