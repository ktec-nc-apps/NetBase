<?php

declare(strict_types=1);

namespace OCA\NetBase\Service;

/**
 * Counts the bytes handed to a stream.
 *
 * For writers that do not say how many bytes the disk took, such as PHP's FTP
 * extension: comparing this count with the size of the finished file shows a
 * file that was cut short.
 */
final class ByteCount extends \php_user_filter {
	private const NAME = 'netbase.bytecount';

	/** @param resource $stream */
	public static function on($stream): object {
		if (!in_array(self::NAME, stream_get_filters(), true)) {
			stream_filter_register(self::NAME, self::class);
		}
		$count = new class {
			public int $bytes = 0;
			/** @var resource|false|null */
			public $filter = null;

			public function off(): void {
				if (is_resource($this->filter)) {
					stream_filter_remove($this->filter);
				}
				$this->filter = null;
			}
		};
		$count->filter = stream_filter_append($stream, self::NAME, STREAM_FILTER_WRITE, $count);
		if (!is_resource($count->filter)) {
			throw new \RuntimeException('The transfer could not be counted');
		}
		return $count;
	}

	public function filter($in, $out, &$consumed, bool $closing): int {
		while ($bucket = stream_bucket_make_writeable($in)) {
			$this->params->bytes += $bucket->datalen;
			$consumed += $bucket->datalen;
			stream_bucket_append($out, $bucket);
		}
		return PSFS_PASS_ON;
	}
}
